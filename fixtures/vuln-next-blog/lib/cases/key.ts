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




const TS_KEY = Buffer.from('ffeeddccbbaa99887766554433221100', 'hex');
export async function POST_encrypt(req: Request) {
  const c = createCipheriv('aes-128-cbc', TS_KEY, Buffer.alloc(16, 0));
  return new Response(c.update(await req.text()));
}
