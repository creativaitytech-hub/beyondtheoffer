const mongoose = require("mongoose");

// One connection per warm function: calls that arrive while it's still opening share the same attempt
let connecting = null;

const connectDB = async () => {
  if (mongoose.connection.readyState === 1) return;
  connecting ??= mongoose
    .connect(process.env.MONGO_URI, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 })
    .finally(() => {
      connecting = null;
    });
  await connecting;
};

module.exports = connectDB;
