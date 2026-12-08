import type { OperationResult } from '@assetnest/sdk';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CircleAlert, Loader2, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { LogoMark } from '../components/layout/Sidebar';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { api, isApiError } from '../lib/api';

const resetSchema = z
  .object({
    newPassword: z
      .string()
      .min(12, 'Password must be at least 12 characters.')
      .max(128, 'Password must be at most 128 characters.'),
    confirmPassword: z.string(),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'newPassword' | 'confirmPassword', string>>>(
    {},
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const parsed = resetSchema.safeParse({ newPassword, confirmPassword });
    if (!parsed.success) {
      const next: typeof fieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'newPassword' || field === 'confirmPassword') {
          next[field] ??= issue.message;
        }
      }
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      await api.post<OperationResult<'resetPassword'>>('/auth/reset-password', {
        token,
        newPassword: parsed.data.newPassword,
      });
      setDone(true);
    } catch (error) {
      setFormError(
        isApiError(error)
          ? error.detail || 'This reset link is invalid or has expired.'
          : 'Could not reset your password. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <Link
        to="/"
        className="mb-8 flex items-center gap-2.5 rounded-md"
        aria-label="AssetNest — go to overview"
      >
        <LogoMark className="h-9 w-9 text-accent" />
        <span className="text-2xl font-semibold tracking-tight">AssetNest</span>
      </Link>

      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Set a new password</CardTitle>
          <CardDescription>
            Resetting your password signs out every existing session on this account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="flex flex-col gap-4">
              <p
                role="status"
                className="flex items-start gap-2.5 rounded-md border border-success/40 bg-success-subtle px-3 py-2.5 text-sm leading-6 text-success-subtle-foreground"
              >
                <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Your password has been reset. Sign in with the new password.</span>
              </p>
              <Link to="/login" className="text-sm font-medium text-accent hover:underline">
                Go to sign in
              </Link>
            </div>
          ) : token === '' ? (
            <div className="flex flex-col gap-4">
              <p
                role="alert"
                className="flex items-start gap-2.5 rounded-md border border-danger/40 bg-danger-subtle px-3 py-2.5 text-sm leading-6 text-danger-subtle-foreground"
              >
                <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>This page needs a reset link. Request a new one from the password help page.</span>
              </p>
              <Link to="/forgot-password" className="text-sm font-medium text-accent hover:underline">
                Request a reset link
              </Link>
            </div>
          ) : (
            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
              {formError !== null && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-md border border-danger/40 bg-danger-subtle px-3 py-2.5 text-sm leading-6 text-danger-subtle-foreground"
                >
                  <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reset-new-password">New password</Label>
                <Input
                  id="reset-new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  aria-invalid={fieldErrors.newPassword !== undefined}
                  aria-describedby={
                    fieldErrors.newPassword !== undefined ? 'reset-new-password-error' : undefined
                  }
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="At least 12 characters"
                />
                {fieldErrors.newPassword !== undefined && (
                  <p id="reset-new-password-error" className="text-sm leading-5 text-danger">
                    {fieldErrors.newPassword}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reset-confirm-password">Confirm new password</Label>
                <Input
                  id="reset-confirm-password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  aria-invalid={fieldErrors.confirmPassword !== undefined}
                  aria-describedby={
                    fieldErrors.confirmPassword !== undefined ? 'reset-confirm-password-error' : undefined
                  }
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Repeat the new password"
                />
                {fieldErrors.confirmPassword !== undefined && (
                  <p id="reset-confirm-password-error" className="text-sm leading-5 text-danger">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
              <Button type="submit" size="md" className="mt-2 w-full" disabled={submitting}>
                {submitting && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                {submitting ? 'Resetting…' : 'Reset password'}
              </Button>
              <Link to="/login" className="text-center text-sm font-medium text-accent hover:underline">
                Back to sign in
              </Link>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
