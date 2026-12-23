'use client';
import { useEffect, useState } from 'react';
import { App } from '../../src/ui/App';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// The app is client-rendered: its data lives in the browser.
export default function Page() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? <App config={url && anonKey ? { url, anonKey } : null} /> : null;
}
