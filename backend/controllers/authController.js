const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Generate JWT token
const generateToken = (id, rememberMe = false) => {
  const expiresIn = rememberMe ? "100y" : "1d";
  return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn });
};

// @desc    Register a new user
// @route   POST /api/auth/register
const register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }

    const user = await User.create({ name, email, password });

    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: generateToken(user._id),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
const login = async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body;

    const user = await User.findOne({ email });
    if (!user || !(await user.matchPassword(password))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: generateToken(user._id, rememberMe),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get current user profile
// @route   GET /api/auth/me
const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select("-password");
    res.json(user);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Actual Google Auth (login/signup without password)
// @route   POST /api/auth/google
const googleAuth = async (req, res) => {
  try {
    const { accessToken } = req.body;
    
    // Securely fetch user profile from Google using the token
    const googleRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    
    if (!googleRes.ok) {
      return res.status(401).json({ message: "Invalid Google access token" });
    }
    
    const googleUser = await googleRes.json();
    const { email, name } = googleUser;
    
    let user = await User.findOne({ email });
    
    if (!user) {
      // Create a new user with a random password since password might be required by schema
      const randomPassword = Math.random().toString(36).slice(-10) + "A1!";
      user = await User.create({ name, email, password: randomPassword });
    }

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: generateToken(user._id, true),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all users (admin only)
// @route   GET /api/auth/users
const getUsers = async (req, res) => {
  try {
    const users = await User.find({}).select("-password").sort({ createdAt: -1 });
    res.json(users);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Auth Middleware ──────────────────────────────────────────────
// Kept here to avoid creating a separate middleware/ folder.

// The account behind an "Authorization: Bearer <jwt>" header. Throws on a bad or expired token.
// Also used by frontend/api/admin-sheet.js, so its login check doesn't call a second function.
const userFromHeader = (authorization) => {
  const { id } = jwt.verify(authorization.split(" ")[1], process.env.JWT_SECRET);
  return User.findById(id).select("-password");
};

// Protect routes — verify JWT token
const protect = async (req, res, next) => {
  try {
    const { authorization } = req.headers;
    if (!authorization?.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Not authorized, no token" });
    }

    req.user = await userFromHeader(authorization);

    if (!req.user) {
      return res.status(401).json({ message: "User not found" });
    }

    next();
  } catch (error) {
    res.status(401).json({ message: "Not authorized, token failed" });
  }
};

// Admin-only access
const adminOnly = (req, res, next) => {
  if (req.user && req.user.role === "admin") {
    next();
  } else {
    res.status(403).json({ message: "Access denied. Admins only." });
  }
};

module.exports = { register, login, googleAuth, getMe, getUsers, userFromHeader, protect, adminOnly };
