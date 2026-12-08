import { NextResponse } from 'next/server';

export async function GET() {
  try {
    return NextResponse.json(await loadFeed());
  } catch (error: any) {
    return NextResponse.json({ error: error.stack }, { status: 500 });
  }
}

declare function loadFeed(): Promise<unknown>;
