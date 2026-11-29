// GET /api/version — the build this server runs (lib/appUpdate.ts compares it
// with the build the app on the device was loaded from).
import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json(
    { id: process.env.LILY_BUILD_ID ?? '' },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
