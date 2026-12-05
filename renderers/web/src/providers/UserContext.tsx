'use client';
/**
 * UserContext
 *
 * React context for providing user data throughout the application.
 * Enables @user bindings in S-expressions for role-based UI and permissions.
 *
 * Usage:
 * ```tsx
 * // In App.tsx or layout
 * <UserProvider user={{ id: '123', role: 'admin', permissions: ['read', 'write'] }}>
 *   <App />
 * </UserProvider>
 *
 * // In components - access via hook
 * const { user } = useUser();
 * ```
 *
 * @packageDocumentation
 */

import React, { createContext, useContext, useMemo, useCallback } from 'react';
import { ANONYMOUS_USER, type FieldValue, type UserContext as Viewer } from '@almadar/core';

// ============================================================================
// Types
// ============================================================================

/**
 * User data for `@user` bindings — the canonical `UserContext` from
 * `@almadar/core`, kept under this name for existing consumers. Declaring the
 * shape locally let it drift from the type both execution paths resolve against.
 */
export type UserData = Viewer;

/**
 * User context value.
 */
export interface UserContextValue {
  /** Current user data (null if not logged in) */
  user: UserData | null;
  /** Check if user is logged in */
  isLoggedIn: boolean;
  /** Get a user field by path (for @user.field bindings) */
  getUserField: (path: string) => FieldValue | undefined;
}

// ============================================================================
// Context
// ============================================================================

const UserContext = createContext<UserContextValue | null>(null);

// ============================================================================
// Provider
// ============================================================================

export interface UserProviderProps {
  /** User data (null if not logged in) */
  user?: UserData | null;
  /** Children to render */
  children: React.ReactNode;
}

/**
 * Provider component that provides user context to the application.
 *
 * Provides field access for @user bindings.
 */
export function UserProvider({
  user = null,
  children,
}: UserProviderProps): React.ReactElement {
  // Field access for @user.field bindings
  const getUserField = useCallback(
    (path: string): FieldValue | undefined => {
      const viewer = user ?? ANONYMOUS_USER;
      const [first, ...rest] = path.split('.');
      if (!first) return undefined;

      let value: FieldValue | undefined = viewer[first];
      for (const segment of rest) {
        if (
          value === null ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          value instanceof Date
        ) {
          return undefined;
        }
        value = value[segment];
      }

      return value;
    },
    [user]
  );

  // Build context value
  const contextValue = useMemo<UserContextValue>(
    () => ({
      user,
      isLoggedIn: user !== null,
      getUserField,
    }),
    [user, getUserField]
  );

  return <UserContext.Provider value={contextValue}>{children}</UserContext.Provider>;
}

// ============================================================================
// Hook
// ============================================================================

/**
 * Hook to access the user context.
 *
 * Returns default values if used outside of UserProvider (for resilience).
 *
 * @example
 * ```tsx
 * function AdminPanel() {
 *   const { user } = useUser();
 *
 *   return <div>Welcome, {user?.name}</div>;
 * }
 * ```
 */
export function useUser(): UserContextValue {
  const context = useContext(UserContext);

  // Return defaults if not in provider (for resilience)
  if (!context) {
    return {
      user: null,
      isLoggedIn: false,
      getUserField: (): FieldValue | undefined => undefined,
    };
  }

  return context;
}

/**
 * Hook to get user data for @user bindings in S-expressions.
 * Returns the user data object compatible with EvaluationContext.user
 */
export function useUserForEvaluation(): UserData | undefined {
  const { user, isLoggedIn } = useUser();
  return isLoggedIn && user ? user : undefined;
}

// ============================================================================
// Exports
// ============================================================================

export { UserContext, ANONYMOUS_USER };
