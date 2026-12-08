import { NextResponse } from 'next/server';

export async function GET() {
  try {
    return NextResponse.json(await loadFeed());
  } catch (error: any) {
    console.error(error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

declare function loadFeed(): Promise<unknown>;
