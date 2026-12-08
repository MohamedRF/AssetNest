import type { OperationResult } from '@assetnest/sdk';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CircleAlert, Loader2, MailCheck } from 'lucide-react';
import { z } from 'zod';
import { LogoMark } from '../components/layout/Sidebar';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { api, isApiError } from '../lib/api';

const forgotSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address.')
    .pipe(z.email('Enter a valid email address, for example you@example.com.')),
});

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const parsed = forgotSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Enter a valid email address.');
      return;
    }
    setFieldError(null);
    setSubmitting(true);
    try {
      await api.post<OperationResult<'forgotPassword'>>('/auth/forgot-password', {
        email: parsed.data.email,
      });
      // Enumeration-safe: the API responds identically whether or not the
      // account exists, so the UI confirms unconditionally.
      setSent(true);
    } catch (error) {
      setFormError(isApiError(error) ? error.detail : 'Could not send the reset email. Please try again.');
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
          <CardTitle>Forgot your password?</CardTitle>
          <CardDescription>
            Enter your account email and we will send a reset link if an account exists for it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <div className="flex flex-col gap-4">
              <p
                role="status"
                className="flex items-start gap-2.5 rounded-md border border-success/40 bg-success-subtle px-3 py-2.5 text-sm leading-6 text-success-subtle-foreground"
              >
                <MailCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  If an account exists for that email, a reset link is on its way. It expires in 30 minutes
                  and can be used once.
                </span>
              </p>
              <Link to="/login" className="text-sm font-medium text-accent hover:underline">
                Back to sign in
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
                <Label htmlFor="forgot-email">Email</Label>
                <Input
                  id="forgot-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  aria-invalid={fieldError !== null}
                  aria-describedby={fieldError !== null ? 'forgot-email-error' : undefined}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
                {fieldError !== null && (
                  <p id="forgot-email-error" className="text-sm leading-5 text-danger">
                    {fieldError}
                  </p>
                )}
              </div>
              <Button type="submit" size="md" className="mt-2 w-full" disabled={submitting}>
                {submitting && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                {submitting ? 'Sending…' : 'Send reset link'}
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
