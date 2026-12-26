import { lazy, useState, useEffect } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import axios from "axios";

import { PublicLayout, AuthLayout, AppLayout, AdminLayout } from "./components/Layouts";
import ProtectedRoute from "./components/ProtectedRoute";
import { countView } from "./utils/publicApi";

import Landing from "./pages/Landing";

// Visitors download only the landing page; the rest arrives in one file per area when it's opened
const from = (load) => (name) => lazy(() => load().then((m) => ({ default: m[name] })));
const student = from(() => import("./pages/student"));
const admin = from(() => import("./pages/admin"));
const legal = from(() => import("./pages/Legal"));

const Auth = lazy(() => import("./pages/Auth"));
const [Feed, News, Saved, Me, Links] = ["Feed", "News", "Saved", "Me", "Links"].map(student);
const [AdminDashboard, AdminFeed, AdminJobs, AdminQuizzes] = ["AdminDashboard", "AdminFeed", "AdminJobs", "AdminQuizzes"].map(admin);
const [Privacy, Terms, DataDeletion] = ["Privacy", "Terms", "DataDeletion"].map(legal);

const homeFor = (user) => (user?.role === "admin" ? "/admin" : "/");

// Only this site's own paths, never "//evil.com" or "/\\evil.com"
const safeNext = (search) => {
  const next = new URLSearchParams(search).get("next") || "";
  return /^\/(?![/\\])/.test(next) ? next : "";
};

// Everything past the landing page needs an account: a visitor is sent to sign up and comes
// back to the page they asked for (an Instagram DM link lands on its apply links after signup)
function SignupFirst() {
  const { pathname, search } = useLocation();
  return <Navigate to={`/register?next=${encodeURIComponent(pathname + search)}`} replace />;
}

// Signed in on /login or /register: on to the page they came for, else home
function AfterAuth({ user }) {
  const { search } = useLocation();
  return <Navigate to={safeNext(search) || homeFor(user)} replace />;
}

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "light");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  // Every open, refresh and page change counts as a visit
  const { pathname } = useLocation();
  useEffect(() => {
    countView();
  }, [pathname]);

  useEffect(() => {
    const stored = localStorage.getItem("user") || sessionStorage.getItem("user");
    if (stored) {
      const parsed = JSON.parse(stored);
      setUser(parsed);
      axios.defaults.headers.common["Authorization"] = `Bearer ${parsed.token}`;
    }
    setLoading(false);
  }, []);

  const loginUser = (userData, rememberMe) => {
    setUser(userData);
    (rememberMe ? localStorage : sessionStorage).setItem("user", JSON.stringify(userData));
    axios.defaults.headers.common["Authorization"] = `Bearer ${userData.token}`;
  };

  const logoutUser = () => {
    setUser(null);
    localStorage.removeItem("user");
    sessionStorage.removeItem("user");
    delete axios.defaults.headers.common["Authorization"];
  };

  const toggleTheme = () => setTheme((t) => (t === "light" ? "dark" : "light"));

  if (loading) return null;

  const shell = { user, theme, onToggleTheme: toggleTheme, onLogout: logoutUser };

  return (
    <>
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: theme === "dark" ? "#1e2040" : "#15162a",
            color: "#ffffff",
            fontFamily: "var(--font)",
            fontSize: "14px",
            borderRadius: "10px",
          },
        }}
      />
      <Routes>
        {/* Visitors: landing page, legal pages, post links */}
        <Route element={<PublicLayout {...shell} />}>
          {!user && <Route path="/" element={<Landing />} />}
          {!user && <Route path="/news" element={<SignupFirst />} />}
          <Route path="/links/:id" element={user ? <Links /> : <SignupFirst />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/data-deletion" element={<DataDeletion />} />
        </Route>

        {/* Sign in / sign up: nothing else on screen */}
        <Route element={<AuthLayout />}>
          <Route path="/login" element={user ? <AfterAuth user={user} /> : <Auth onLogin={loginUser} />} />
          <Route path="/register" element={user ? <AfterAuth user={user} /> : <Auth signup onLogin={loginUser} />} />
        </Route>

        {/* Students: the app with the bottom nav */}
        {user && (
          <Route element={<AppLayout {...shell} />}>
            <Route path="/" element={<Feed />} />
            <Route path="/news" element={<News />} />
            <Route path="/saved" element={<Saved />} />
            <Route path="/me" element={<Me {...shell} />} />
          </Route>
        )}

        {/* Admin console */}
        <Route element={<ProtectedRoute user={user} adminOnly><AdminLayout {...shell} /></ProtectedRoute>}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/feed" element={<AdminFeed />} />
          <Route path="/admin/jobs" element={<AdminJobs />} />
          <Route path="/admin/quizzes" element={<AdminQuizzes />} />
        </Route>

        {/* Old links keep working */}
        <Route path="/jobs" element={<Navigate to={user ? "/" : "/login"} replace />} />
        <Route path="/quizzes" element={<Navigate to={user ? "/?kind=events" : "/login"} replace />} />
        {!user && <Route path="/saved" element={<SignupFirst />} />}
        {!user && <Route path="/me" element={<SignupFirst />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default App;
