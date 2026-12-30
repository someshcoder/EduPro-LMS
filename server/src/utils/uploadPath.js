const path = require('path');
const fs = require('fs');

/**
 * Resolve the root directory for uploaded media files.
 * Uses process.env.UPLOAD_DIR when set (e.g. a persistent directory on hosting),
 * falling back to <cwd>/uploads for local development.
 */
const getUploadRoot = () => {
  const configured = process.env.UPLOAD_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(process.cwd(), 'uploads');
};

/**
 * Ensure and return the disk directory for an upload subfolder (e.g. 'videos', 'thumbnails').
 */
const ensureUploadSubdir = (subdir) => {
  const dir = path.join(getUploadRoot(), subdir);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};

/**
 * Convert a multer-uploaded file into a relative public path ('uploads/<subdir>/<filename>')
 * regardless of where UPLOAD_DIR stores files on disk.
 */
const toPublicUploadPath = (file) => {
  if (!file) return '';
  const root = getUploadRoot();
  const resolvedFile = path.resolve(file.path);
  const relative = path.relative(root, resolvedFile).replace(/\\/g, '/');
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return `uploads/${relative}`;
  }
  return file.path.replace(/\\/g, '/');
};

module.exports = {
  getUploadRoot,
  ensureUploadSubdir,
  toPublicUploadPath,
};
