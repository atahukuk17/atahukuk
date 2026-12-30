"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, clearAuthTokens, getRefreshToken, User } from "@/lib/api";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  needsSetup: boolean;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  needsSetup: false,
  refreshUser: async () => {},
  logout: async () => {},
});

const PUBLIC_PREFIXES = ["/login", "/setup", "/invite"];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  const refreshUser = useCallback(async () => {
    try {
      const st = await apiFetch<{ needs_setup: boolean }>("/api/auth/setup-status", {}, false);
      setNeedsSetup(st.needs_setup);
      if (st.needs_setup) {
        setUser(null);
        setLoading(false);
        return;
      }
      const me = await apiFetch<{ user: User }>("/api/auth/me");
      setUser(me.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    if (loading) return;
    const isPublic = PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
    if (needsSetup && pathname !== "/setup") {
      router.replace("/setup");
      return;
    }
    if (!needsSetup && !user && !isPublic) {
      router.replace("/login");
      return;
    }
    if (user && (pathname === "/login" || pathname === "/setup")) {
      router.replace("/");
    }
  }, [loading, needsSetup, user, pathname, router]);

  const logout = useCallback(async () => {
    try {
      const rt = getRefreshToken();
      await apiFetch(
        "/api/auth/logout",
        {
          method: "POST",
          body: rt ? JSON.stringify({ refresh_token: rt }) : undefined,
        },
        false
      );
    } catch {
      // yoksay
    }
    clearAuthTokens();
    setUser(null);
    router.replace("/login");
  }, [router]);

  return (
    <AuthContext.Provider value={{ user, loading, needsSetup, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
