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




export async function GET_proxy_safe(req: Request) {
  const u = new URL(new URL(req.url).searchParams.get('u') ?? '');
  if (u.protocol !== 'https:' || u.hostname !== 'img.partner.example') return new Response('bad', { status: 400 });
  const r = await fetch(u);
  return new Response(await r.text());
}
