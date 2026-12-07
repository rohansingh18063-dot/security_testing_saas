import jwt from "jsonwebtoken";

// FAKE signing secret for a fixture.
const JWT_SECRET = "9f8b2c7d4e1a6035b8c9d2e7f4a1b6c3d8e5f2a7b4c1d6e3f0a9b8c7d6e5f4a3";

export function signToken(userId: number, role: string): string {
  return jwt.sign({ sub: userId, role }, JWT_SECRET, { expiresIn: "7d" });
}

export function verifyToken(token: string): { sub: number; role: string } | null {
  try {
    return jwt.verify(token, JWT_SECRET) as { sub: number; role: string };
  } catch {
    return null;
  }
}
