import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error("JWT_SECRET is not set");

export type Session = { sub: number; role: string };

export function signToken(userId: number, role: string): string {
  return jwt.sign({ sub: userId, role }, JWT_SECRET as string, { expiresIn: "7d", algorithm: "HS256" });
}

export function verifyToken(token: string): Session | null {
  try {
    return jwt.verify(token, JWT_SECRET as string, { algorithms: ["HS256"] }) as unknown as Session;
  } catch {
    return null;
  }
}

export function getSession(req: Request): Session | null {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  return token ? verifyToken(token) : null;
}
