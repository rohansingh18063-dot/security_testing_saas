import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createHash, createCipheriv, randomBytes, randomUUID } from 'node:crypto';
import { execSync, execFileSync } from 'node:child_process';
import https from 'node:https';
import jwt from 'jsonwebtoken';
import merge from 'lodash/merge';
import argon2 from 'argon2';
import { z } from 'zod';
import { NextResponse } from 'next/server';
import { users, invites, prisma, defaults, Schema, Prefs, unserialize } from '../db';




export async function POST_register(req: Request) {
  const { password } = await req.json();
  const hash = createHash('sha256').update(password).digest('hex');
  return Response.json({ hash });
}
