// Minimal static file server for Azure App Service (Linux)
const express = require('express');
const compression = require('compression');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 8080;

app.use('/node_modules', (_req, res) => res.sendStatus(404));
app.use(compression());

const noCacheHtml = (res, filePath) => {
  if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
};

// Hashed build files never change, and a missing one must 404 instead of falling back to index.html.
app.use('/assets', express.static(path.join(__dirname, 'assets'), {
  immutable: true,
  maxAge: '1y',
}));
app.use('/assets', (_req, res) => res.sendStatus(404));

// Serve static files from current directory (dist files are at root)
app.use(express.static(path.join(__dirname), {
  index: false, // Don't auto-serve index.html, we'll handle it manually
  extensions: ['html', 'js', 'css', 'json', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'woff', 'woff2', 'ttf', 'eot'],
  setHeaders: noCacheHtml,
}));

// Handle React Router - all routes serve index.html (SPA routing)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
});

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`✓ Frontend server running on port ${PORT}`);
  console.log(`✓ Serving static files from: ${__dirname}`);
});

// Keep process alive
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});
