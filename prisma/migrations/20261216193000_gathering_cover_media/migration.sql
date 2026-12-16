-- Cover photos use the same moderated upload path as moments and avatars.
ALTER TYPE "MediaPurpose" ADD VALUE IF NOT EXISTS 'gathering';
