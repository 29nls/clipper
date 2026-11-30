import { NextResponse } from "next/server";
import { z } from "zod";
import { registerUser } from "@/auth/register";

const bodySchema = z.object({
  email: z.string().trim().min(1),
  password: z.string().min(1),
  fullName: z.string().trim().optional(),
});

const STATUS: Record<string, number> = {
  invalid_email: 400,
  weak_password: 400,
  email_exists: 409,
};

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "email and password are required",
          requestId,
        },
      },
      { status: 400 }
    );
  }

  const result = await registerUser(parsed.data);
  if (result.ok) {
    return NextResponse.json(
      {
        success: true,
        data: {
          id: result.user.id,
          email: result.user.email,
          status: "pending",
          emailVerificationRequired: true,
        },
        requestId,
      },
      { status: 201 }
    );
  }

  return NextResponse.json(
    {
      success: false,
      error: {
        code: `AUTH_${result.reason.toUpperCase()}`,
        message:
          result.reason === "email_exists"
            ? "Email already registered"
            : "Password does not meet policy",
        requestId,
      },
    },
    { status: STATUS[result.reason] ?? 400 }
  );
}
