import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import type { User } from "@/types/models";
import { supabase } from "@/integrations/supabase/client";
import { recoveryRedirectUrl } from "./password-recovery";

// ---------------------------------------------------------------------------
// Frontend-only authentication context.
//
// This is architecture, not a real auth backend. All calls resolve locally
// and never talk to a server. When Lovable Cloud (or another auth provider)
// is wired in, only the implementations inside AuthProvider change — every
// consumer (route guards, header, dashboard pages) keeps using this hook.
// ---------------------------------------------------------------------------

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** True after a password-recovery link was opened in this tab and until the new password is saved. */
  passwordRecovery: boolean;
  /** `returnTo` is a path inside the site (a gift page) to come back to after the new password is saved. */
  requestPasswordReset: (email: string, returnTo?: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  resendVerification: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Kept for the tab only, so reloading the "new password" page does not lose an opened recovery link.
const RECOVERY_FLAG = "joy.password-recovery";
function storeRecovery(on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(RECOVERY_FLAG, "1");
    else window.sessionStorage.removeItem(RECOVERY_FLAG);
  } catch {
    // Private mode: the flag then lives in memory only.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  useEffect(() => {
    let mounted = true;
    try {
      if (window.sessionStorage.getItem(RECOVERY_FLAG) === "1") setPasswordRecovery(true);
    } catch {
      // ignore
    }
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const u = data.session?.user;
      if (u) {
        setUser({ id: u.id, email: u.email ?? "", displayName: (u.user_metadata?.display_name as string) ?? u.email ?? "" } as unknown as User);
        setStatus("authenticated");
      } else {
        setStatus("unauthenticated");
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((evt, session) => {
      if (evt === "PASSWORD_RECOVERY") {
        storeRecovery(true);
        setPasswordRecovery(true);
      } else if (evt === "SIGNED_OUT") {
        storeRecovery(false);
        setPasswordRecovery(false);
      }
      const u = session?.user;
      if (u) {
        setUser({ id: u.id, email: u.email ?? "", displayName: (u.user_metadata?.display_name as string) ?? u.email ?? "" } as unknown as User);
        setStatus("authenticated");
      } else {
        setUser(null);
        setStatus("unauthenticated");
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      isAuthenticated: status === "authenticated" && user !== null,
      signIn: async (email, password) => {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      signUp: async (email, password) => {
        const { error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
      },
      signOut: async () => {
        // Joint assistance: signing out withdraws the customer's consent at once (never blocks the sign-out).
        try {
          await Promise.race([supabase.rpc("support_assist_logout"), new Promise((resolve) => setTimeout(resolve, 2500))]);
        } catch { /* the presence timeout ends the session */ }
        await supabase.auth.signOut();
      },
      passwordRecovery,
      requestPasswordReset: async (email, returnTo) => {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: recoveryRedirectUrl(window.location.origin, returnTo),
        });
        if (error) throw error;
      },
      updatePassword: async (newPassword) => {
        // A recovery session sets the password without the current one.
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
        storeRecovery(false);
        setPasswordRecovery(false);
      },
      resendVerification: async () => {
        // Placeholder — will resend the verification email.
      },
    }),
    [status, user, passwordRecovery],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}