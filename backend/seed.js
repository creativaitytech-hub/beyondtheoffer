// Creates the admin, or gives an existing account a new password and the admin role.
// Asks for both, so the password isn't left in the shell history:  npm run seed

const mongoose = require("mongoose");
const readline = require("readline/promises");
require("dotenv").config({ quiet: true });
const User = require("./models/User");

const main = async () => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const email = (await rl.question("Admin email: ")).trim().toLowerCase();
  const password = (await rl.question("New password (12+ characters): ")).trim();
  rl.close();
  if (!email.includes("@") || password.length < 12) throw new Error("Enter an email and a password of 12 or more characters.");

  await mongoose.connect(process.env.MONGO_URI);
  const user = await User.findOne({ email });
  if (user) {
    user.set({ password, role: "admin" });
    await user.save(); // the model hashes it
    console.log(`✅ New password saved for ${email}`);
  } else {
    await User.create({ name: "Admin", email, password, role: "admin" });
    console.log(`✅ Admin created: ${email}`);
  }
};

main()
  .catch((err) => {
    console.error("❌", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
