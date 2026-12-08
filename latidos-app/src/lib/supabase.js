import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://pasxprjrhxvsjqvyccdz.supabase.co';
// Clave pública (anon): puede ir en la app. La seguridad la ponen las reglas RLS de Supabase.
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhc3hwcmpyaHh2c2pxdnljY2R6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg3MTIyMTksImV4cCI6MjEwNDI4ODIxOX0.M4RfjTE2yMNvNIAUt5ii1Y1eJBr6BkAoKDJ1gWmnKMs';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

// Web pública de la app. Los enlaces de los correos (confirmar cuenta) llevan
// aquí; esta dirección debe estar en Supabase > Authentication > URL
// Configuration (Site URL o Redirect URLs).
export const APP_URL = import.meta.env.VITE_APP_URL || 'https://latidos-app-two.vercel.app';

/** A dónde vuelve el usuario al pulsar el enlace del correo de confirmación. */
export function getAuthRedirectUrl() {
  // En la app de Android el origen es local (no sirve en un correo): se usa la web.
  if (Capacitor.isNativePlatform()) return APP_URL;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return /^https?:\/\//.test(origin) ? origin : APP_URL;
}
