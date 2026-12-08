import jwt from 'jsonwebtoken';

export function signSession(userId: string, key: string): string {
  return jwt.sign({ sub: userId }, key, { algorithm: 'HS256', expiresIn: '30m' });
}
