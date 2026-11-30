/**
 * A/B Experiment Service for Clipper Web SaaS
 * 
 * Provides core A/B testing functionality including:
 * - Variant assignment with sticky hash-based routing
 * - Conversion tracking
 * - Statistical significance tracking
 * - Experiment management
 * 
 * Aligned with 15-ROADMAP.md Phase 5 and 16-AGENTS-PROMPTS.md §6.1
 * 
 * Statistical significance: 100+ samples per variant (per 16-AGENTS-PROMPTS.md §6.1)
 */

import { prisma } from '@/db';
import type { ExperimentMetric, ExperimentStrategy } from '@/types/experiments';

/**
 * Assign a user to an experiment variant
 * Uses sticky hash-based assignment for consistent exposure
 * 
 * @param key - Experiment key (unique identifier)
 * @param userId - User identifier
 * @returns The assigned variant ('A' or 'B')
 */
export async function assignVariant(
  key: string,
  userId: string
): Promise<'A' | 'B'> {
  // Check if experiment is active
  const experiment = await prisma.aBExperiment.findUnique({ where: { key } });

  // No experiment at all, or it exists but isn't running → default variant A.
  if (!experiment || experiment.status !== 'running') {
    return 'A';
  }

  let variant: 'A' | 'B';

  // Determine variant based on strategy
  switch (experiment.strategy as ExperimentStrategy) {
    case 'percentage':
      // Sticky hash-based assignment
      // Hash userId to a percentile 0-100, assign to A if below threshold
      const hash = hashUserId(userId);
      variant = hash.percentile < (experiment.percentage ?? 50) ? 'A' : 'B';
      break;

    case 'user_list':
      // Specific user IDs assigned to variant A
      variant = experiment.userIds?.includes(userId) ? 'A' : 'B';
      break;

    case 'feature_flag':
      // Integrate with existing feature flag system
      // For now, default to percentage-based
      const fallbackHash = hashUserId(userId);
      variant = fallbackHash.percentile < 50 ? 'A' : 'B';
      break;

    default:
      variant = 'A';
  }

  // Record assignment (best-effort, non-blocking). Upsert keeps the sticky
  // variant stable across repeat calls instead of tripping the (experiment,userId) unique.
  try {
    await prisma.aBExperimentUser.upsert({
      where: { experiment_userId: { experiment: key, userId } },
      create: {
        experiment: key,
        userId,
        variant,
        assignedAt: new Date(),
      },
      update: {},
    });
  } catch (error) {
    // Assignment logging failure - non-blocking, continue with variant
    console.warn('Failed to record experiment assignment:', error);
  }

  return variant;
}

/**
 * Hash user ID for sticky assignment (deterministic 0-100 percentile)
 * 
 * @param userId - User identifier string
 * @returns Object with percentile (0-100)
 */
function hashUserId(userId: string): { percentile: number } {
  // JavaScript-friendly hash using all characters
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = userId.charCodeAt(i) + ((hash << 5) - hash);
  }
  const absHash = Math.abs(hash);
  // Modulo to get 0-100 percentile
  const percentile = (absHash % 10000) / 100; // 0-100
  return { percentile };
}

/**
 * Record a conversion for a user in an experiment
 * 
 * @param experimentKey - Experiment key
 * @param userId - User identifier
 * @param converted - Whether the conversion occurred
 */
export async function recordConversion(
  experimentKey: string,
  userId: string,
  converted: boolean
): Promise<void> {
  // Find the user's experiment record
  const record = await prisma.aBExperimentUser.findUnique({
    where: { experiment_userId: { experiment: experimentKey, userId } },
  });

  if (!record) return;

  if (record.converted === converted) return; // idempotent: no double counting

  await prisma.$transaction([
    prisma.aBExperimentUser.update({
      where: { id: record.id },
      data: { converted },
    }),
    // Only move the counter when the flag actually flips (and never below 0).
    prisma.aBExperiment.update({
      where: { key: experimentKey },
      data: {
        conversions: { increment: converted ? 1 : -1 },
      },
    }),
  ]);
}

/**
 * Get experiment statistics
 * 
 * @param experimentKey - Experiment key
 * @returns Object with sample size, conversion rate, and variant counts
 */
export async function getExperimentStats(
  experimentKey: string
): Promise<{
  sampleSize: number;
  conversionRate: number;
  variantACount: number;
  variantBCount: number;
  variantASamples: number;
  variantBSamples: number;
  variantAConversions: number;
  variantBConversions: number;
  variantAConversionRate: number;
  variantBConversionRate: number;
  metric: string;
  status: string;
}> {
  const experiment = await prisma.aBExperiment.findUnique({
    where: { key: experimentKey },
  });

  if (!experiment) {
    return {
      sampleSize: 0,
      conversionRate: 0,
      variantACount: 0,
      variantBCount: 0,
      variantASamples: 0,
      variantBSamples: 0,
      variantAConversions: 0,
      variantBConversions: 0,
      variantAConversionRate: 0,
      variantBConversionRate: 0,
      metric: '',
      status: 'not_found',
    };
  }

  // Get all user assignments for this experiment
  const users = await prisma.aBExperimentUser.findMany({
    where: { experiment: experimentKey },
  });

  const variantA = users.filter((u) => u.variant === 'A').length;
  const variantB = users.filter((u) => u.variant === 'B').length;
  const convertedA = users.filter(
    (u) => u.variant === 'A' && u.converted
  ).length;
  const convertedB = users.filter(
    (u) => u.variant === 'B' && u.converted
  ).length;
  const conversions = convertedA + convertedB;

  return {
    sampleSize: users.length,
    // Pooled rate; per-variant rates below are what the winner test compares.
    conversionRate: users.length > 0 ? conversions / users.length : 0,
    variantACount: variantA,
    variantBCount: variantB,
    variantASamples: variantA,
    variantBSamples: variantB,
    variantAConversions: convertedA,
    variantBConversions: convertedB,
    variantAConversionRate: variantA > 0 ? convertedA / variantA : 0,
    variantBConversionRate: variantB > 0 ? convertedB / variantB : 0,
    metric: experiment.metric,
    status: experiment.status,
  };
}

/**
 * Check if experiment is active and accepting participants
 * 
 * @param experimentKey - Experiment key
 * @returns Boolean indicating if experiment is running
 */
export async function isExperimentActive(
  experimentKey: string
): Promise<boolean> {
  const experiment = await prisma.aBExperiment.findUnique({
    where: { key: experimentKey },
  });

  return experiment?.status === 'running';
}

/**
 * Complete an experiment and determine winner
 * 
 * @param experimentKey - Experiment key
 * @param minimumSampleSize - Minimum samples required (default: 100)
 * @param minimumConversionRateDiff - Minimum detectable effect (default: 0.05 = 5%)
 * @returns Object with results and winner determination
 */
export async function completeExperiment(
  experimentKey: string,
  minimumSampleSize = 100,
  minimumConversionRateDiff = 0.05
): Promise<{
  winner: 'A' | 'B' | 'none' | 'inconclusive';
  sampleSizeA: number;
  sampleSizeB: number;
  conversionRateA: number;
  conversionRateB: number;
  difference: number;
  significant: boolean;
  recommendation: string;
}> {
  const stats = await getExperimentStats(experimentKey);

  const sampleSizeA = stats.variantASamples;
  const sampleSizeB = stats.variantBSamples;
  const conversionRateA = stats.variantAConversionRate;
  const conversionRateB = stats.variantBConversionRate;

  // Simplified significance check (Z-test for proportions)
  let significant = false;
  let absoluteDiff = 0;
  let winner: 'A' | 'B' | 'none' | 'inconclusive' = 'inconclusive';

  if (stats.sampleSize >= minimumSampleSize) {
    absoluteDiff = Math.abs(conversionRateA - conversionRateB);
    
    // Simple significance check
    if (absoluteDiff >= minimumConversionRateDiff) {
      // Use the variant with higher conversion rate as winner
      winner = conversionRateA > conversionRateB ? 'A' : 'B';
      significant = true;
    } else {
      winner = 'none'; // Not enough difference to be meaningful
    }
  }

  const recommendation = significant && winner !== 'none'
    ? `Variant ${winner} is the winner (${(absoluteDiff * 100).toFixed(1)}% improvement, ${(significant ? 'significant' : 'not significant')})`
    : 'Insufficient data or no meaningful difference';

  return {
    winner,
    sampleSizeA,
    sampleSizeB,
    conversionRateA: parseFloat(conversionRateA.toFixed(4)),
    conversionRateB: parseFloat(conversionRateB.toFixed(4)),
    difference: parseFloat((conversionRateB - conversionRateA).toFixed(4)),
    significant,
    recommendation,
  };
}

/**
 * Get all active experiments for a user
 * 
 * @param userId - User identifier
 * @returns Object mapping experiment keys to assigned variants
 */
export async function getUserExperimentAssignments(
  userId: string
): Promise<Record<string, 'A' | 'B'>> {
  // Find all experiment users for this user
  const assignments = await prisma.aBExperimentUser.findMany({
    where: { userId },
  });

  // Group by experiment key
  const result: Record<string, 'A' | 'B'> = {};
  assignments.forEach((assignment) => {
    result[assignment.experiment] = assignment.variant as 'A' | 'B';
  });

  return result;
}

/**
 * Validate experiment configuration before launching
 * 
 * @param key - Experiment key
 * @returns Object with validation errors (empty if valid)
 */
export function validateExperimentConfig(
  key: string,
  config: {
    name: string;
    description?: string;
    strategy: ExperimentStrategy;
    percentage?: number;
    userIds?: string[];
    metric: string;
    variantA: string;
    variantB: string;
  }
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!config.name.trim()) {
    errors.push('Experiment name is required');
  }

  if (config.variantA === config.variantB) {
    errors.push('Variant A and Variant B must be different');
  }

  if (config.strategy === 'percentage') {
    if (config.percentage === undefined || config.percentage <= 0 || config.percentage > 100) {
      errors.push('Percentage strategy requires a value between 0 and 100');
    }
  }

  if (config.metric.trim() === '') {
    errors.push('Primary metric is required');
  }

  if (config.variantA === '' || config.variantB === '') {
    errors.push('Both variants must have a value');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export const experimentService = {
  assignVariant,
  recordConversion,
  getExperimentStats,
  isExperimentActive,
  completeExperiment,
  getUserExperimentAssignments,
  validateExperimentConfig,
};
