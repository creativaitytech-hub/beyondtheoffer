import { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import axios from "axios";
import toast from "react-hot-toast";
import { GoogleOAuthProvider, useGoogleLogin } from "@react-oauth/google";
import usePageMeta from "../hooks/usePageMeta";

// Without an ID the page still opens; only the Google button fails
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "YOUR_GOOGLE_CLIENT_ID";

const GoogleLogo = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
  </svg>
);

const Field = ({ label, id, ...input }) => (
  <div className="form-group">
    <label htmlFor={id}>{label}</label>
    <input id={id} name={id} className="form-control" required {...input} />
  </div>
);

// Instagram's and Facebook's built-in browsers: Google refuses sign-in inside them
const IN_APP = typeof navigator !== "undefined" && /Instagram|FBAN|FBAV/i.test(navigator.userAgent);

// Log in and sign up are one form; sign up adds the name, log in adds "Remember me"
function AuthForm({ signup, onLogin }) {
  const { search } = useLocation();
  // Sent here from a post's links page (Instagram DM): fetch its links while they sign up
  useEffect(() => {
    const id = (new URLSearchParams(search).get("next") || "").match(/^\/links\/([A-Za-z0-9_-]{3,40})/)?.[1];
    if (id) fetch(`/api/post-links?id=${encodeURIComponent(id)}`).catch(() => {});
  }, [search]);
  const [form, setForm] = useState({ name: "", email: "", password: "", rememberMe: false });
  const [loading, setLoading] = useState(""); // which button is working: "form" | "google"
  usePageMeta(signup ? "Create account" : "Log in");

  const handleChange = ({ target: t }) => setForm({ ...form, [t.name]: t.type === "checkbox" ? t.checked : t.value });

  const send = async (button, path, body, remember, greet, failed) => {
    setLoading(button);
    try {
      const { data } = await axios.post(path, body);
      toast.success(greet(data));
      onLogin(data, remember);
    } catch (error) {
      toast.error(error.response?.data?.message || failed);
    } finally {
      setLoading("");
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const { name, email, password, rememberMe } = form;
    if (signup) send("form", "/api/auth/register", { name, email, password }, false, () => "Account created", "Couldn't create the account. Try again.");
    else send("form", "/api/auth/login", { email, password, rememberMe }, rememberMe, (d) => `Welcome back, ${d.name}`, "Couldn't log in. Try again.");
  };

  const google = useGoogleLogin({
    onSuccess: ({ access_token }) =>
      send("google", "/api/auth/google", { accessToken: access_token }, true, (d) => `Welcome, ${d.name}`, "Google sign-in didn't work. Try again."),
    onError: () => toast.error("Google sign-in was cancelled."),
  });

  return (
    <div className="form-card">
      <h1>{signup ? "Create your account" : "Welcome back"}</h1>
      <p>{signup ? "Free, and it takes under a minute." : "Log in to see every opening."}</p>
      {IN_APP && (
        <p className="form-note">
          Inside Instagram, Google sign-in may not open. Use your email below, or tap ⋯ and choose Open in browser.
        </p>
      )}

      <button type="button" className={`btn btn-secondary${loading === "google" ? " is-busy" : ""}`} onClick={() => google()} disabled={!!loading}>
        <GoogleLogo />
        {loading === "google" ? "Connecting to Google…" : "Continue with Google"}
      </button>
      <div className="form-or"><span>or use your email</span></div>

      <form onSubmit={handleSubmit}>
        {signup && <Field label="Full name" id="name" type="text" autoComplete="name" value={form.name} onChange={handleChange} />}
        <Field label="Email" id="email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={handleChange} />
        <Field
          label="Password"
          id="password"
          type="password"
          autoComplete={signup ? "new-password" : "current-password"}
          placeholder={signup ? "At least 6 characters" : ""}
          minLength={signup ? 6 : undefined}
          value={form.password}
          onChange={handleChange}
        />
        {!signup && (
          <label className="toggle-check">
            <input type="checkbox" name="rememberMe" checked={form.rememberMe} onChange={handleChange} />
            Remember me
          </label>
        )}
        <button type="submit" className={`btn btn-primary${loading === "form" ? " is-busy" : ""}`} disabled={!!loading}>
          {signup ? (loading === "form" ? "Creating account…" : "Create account") : loading === "form" ? "Logging in…" : "Log in"}
        </button>
      </form>

      <p className="form-footer">
        {signup ? "Already have an account? " : "New here? "}
        <Link to={`${signup ? "/login" : "/register"}${search}`}>{signup ? "Log in" : "Create account"}</Link>
      </p>
    </div>
  );
}

// Google's script loads here only, not on every page
export default function Auth(props) {
  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <AuthForm key={String(props.signup)} {...props} />
    </GoogleOAuthProvider>
  );
}
