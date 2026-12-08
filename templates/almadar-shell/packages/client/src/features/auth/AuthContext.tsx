import React from 'react';
import { AuthProvider as BaseAuthProvider, useAuth } from '@almadar/shell-web/auth/react';
import { connectAppAuth } from '../../config/auth';

/** The app's auth context over `@almadar/shell-web/auth/react`, connected to the issuer the app declares. */
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <BaseAuthProvider connect={connectAppAuth}>{children}</BaseAuthProvider>
);

export const useAuthContext = useAuth;
