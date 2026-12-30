require('dotenv').config();
const app = require('./src/app');
const connectDB = require('./src/config/db');

const PORT = process.env.PORT || 5000;

process.on('unhandledRejection', (err) => {
  console.error('⚠️ Unhandled Promise Rejection:', err?.message || err);
});

const startServer = async () => {
  try {
    await connectDB();
    const server = app.listen(PORT, () => {
      console.log(`🚀 CourseEarn LMS Server running on http://localhost:${PORT}`);
      console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🔗 API Health: http://localhost:${PORT}/api/health`);
    });

    // Keep-alive timeout > browser/proxy idle pool (prevents ERR_CONNECTION_RESET on pooled sockets)
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  } catch (error) {
    console.error('❌ Server failed to start:', error.message);
    process.exit(1);
  }
};

startServer();
