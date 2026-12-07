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




export async function GET_go_safe(req: Request) {
  const u = new URL(new URL(req.url).searchParams.get('next') ?? '/', 'https://app.example.test');
  return NextResponse.redirect(u.host === 'app.example.test' ? u.toString() : 'https://app.example.test/');
}
