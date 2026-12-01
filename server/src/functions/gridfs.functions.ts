import { mongo } from 'mongoose';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { getConnection } from '../utils/Connections.js';
import { ApiError } from '../utils/ApiError.js';

export async function getMediaBucket() {
  const connection = await getConnection();
  if (!connection.db) throw ApiError.internal('Media database is unavailable');
  return new mongo.GridFSBucket(connection.db, { bucketName: 'media' });
}

export async function uploadMediaToMongo(file: Express.Multer.File, userId: string) {
  const bucket = await getMediaBucket();
  // Leave room in the Atlas Free database for accounts and chat history.
  const files = await bucket.find().project({ length: 1 }).toArray();
  const storedBytes = files.reduce((sum, file) => sum + file.length, 0);
  if (storedBytes + file.size > 128 * 1024 * 1024) {
    throw new ApiError('Free media storage is full (128 MB)', 413);
  }
  const stream = bucket.openUploadStream(randomUUID(), {
    metadata: { contentType: file.mimetype, originalName: file.originalname, userId },
  });
  try {
    await pipeline(createReadStream(file.path), stream);
  } catch (error) {
    await bucket.delete(stream.id).catch(() => undefined);
    throw error;
  }
  const origin = process.env.PUBLIC_SITE_URL;
  if (!origin) {
    await bucket.delete(stream.id);
    throw ApiError.internal('PUBLIC_SITE_URL is required for MongoDB media storage');
  }
  return `${origin.replace(/\/+$/, '')}/v1/api/upload/media/${stream.id}`;
}

export async function readStoredMedia(url: string, userId: string) {
  const id = new URL(url).pathname.match(/^\/v1\/api\/upload\/media\/([a-f\d]{24})$/i)?.[1];
  if (!id) return undefined;
  const bucket = await getMediaBucket();
  const _id = new mongo.ObjectId(id);
  const file = await bucket.find({ _id, 'metadata.userId': userId }).next();
  if (!file) throw ApiError.notFound('Media not found');
  const chunks: Buffer[] = [];
  for await (const chunk of bucket.openDownloadStream(_id)) chunks.push(Buffer.from(chunk));
  return { bytes: new Uint8Array(Buffer.concat(chunks)), mime: String(file.metadata?.contentType || 'application/octet-stream') };
}
