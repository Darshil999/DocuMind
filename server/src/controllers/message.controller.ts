import type { Request, Response, NextFunction } from "express";
import {
  streamText,
  type FilePart,
  type ImagePart,
  type ModelMessage,
  type TextPart,
  type UserContent,
} from "ai";
import { resolveModel } from "../utils/AiProvider.js";
import { getConnection } from "../utils/Connections.js";
import { ApiError } from "../utils/ApiError.js";
import { getConversationsModel } from "../models/conversations.model.js";
import { getMessagesModel } from "../models/message.model.js";
import type { IMessage, IMessageMediaItem } from "../models/message.model.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { normalizeDocumentationSlug } from "../constants/documentation.js";
import { readStoredMedia } from '../functions/gridfs.functions.js';

type MessageInputMedia = {
  url: string;
  mimeType: string;
  fileName?: string;
  mediaType?: "image" | "audio" | "video" | "document";
};

async function fetchRemoteMedia(
  url: string,
  mimeFallback: string,
): Promise<{ bytes: Uint8Array; mime: string }> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch media (${response.status}): ${url}`);
  }
  const mime =
    response.headers.get("content-type")?.split(";")[0]?.trim() || mimeFallback;
  const buf = Buffer.from(await response.arrayBuffer());
  return { bytes: new Uint8Array(buf), mime };
}

const DEFAULT_GROQ_VISION_MODEL =
  "qwen/qwen3.8-27b";

function userContentIsMultimodal(content: UserContent): boolean {
  return Array.isArray(content) && content.some(part => part.type === 'image');
}

function messagesIncludeMultimodalUserTurns(messages: ModelMessage[]): boolean {
  return messages.some(
    (m) => m.role === "user" && userContentIsMultimodal(m.content as UserContent),
  );
}

function groqModelIdSupportsVisionUserContent(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return (
    id.includes("llama-4") ||
    id.includes("llama4") ||
    id.includes("vision") || id.includes('qwen3.8')
  );
}

function resolveEffectiveGroqModelId(
  requestedModel: string,
  messages: ModelMessage[],
): string {
  if (!messagesIncludeMultimodalUserTurns(messages)) return requestedModel;
  if (groqModelIdSupportsVisionUserContent(requestedModel)) return requestedModel;
  const fromEnv = process.env.GROQ_VISION_MODEL_ID?.trim();
  return fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_GROQ_VISION_MODEL;
}

function mediaItemIsImage(item: MessageInputMedia): boolean {
  return (
    item.mimeType?.startsWith("image/") === true || item.mediaType === "image"
  );
}

function mediaItemIsText(item: MessageInputMedia): boolean {
  return item.mimeType.startsWith('text/') || ['application/json', 'application/xml'].includes(item.mimeType);
}

async function buildUserContent(
  content: string,
  media: MessageInputMedia[] | undefined,
  provider: string,
  userId: string,
): Promise<UserContent> {
  if (!media?.length) return content;

  const text = content?.trim().length
    ? content
    : "Please analyze the attached media and describe key details.";

  const parts: Array<TextPart | ImagePart | FilePart> = [{ type: "text", text }];

  for (const item of media) {
    const isImage = mediaItemIsImage(item);
    const stored = await readStoredMedia(item.url, userId);
    if (mediaItemIsText(item)) {
      const file = stored || await fetchRemoteMedia(item.url, item.mimeType);
      parts.push({ type: 'text', text: `Attachment: ${item.fileName || 'document'}\n${new TextDecoder().decode(file.bytes).slice(0, 60000)}` });
      continue;
    }
    if (stored) {
      parts.push(isImage
        ? { type: 'image', image: stored.bytes, mediaType: stored.mime }
        : { type: 'file', data: stored.bytes, mediaType: stored.mime, filename: item.fileName });
      continue;
    }

    if (provider === "groq") {
      if (isImage) {
        const { bytes, mime } = await fetchRemoteMedia(
          item.url,
          item.mimeType || "image/jpeg",
        );
        parts.push({
          type: "image",
          image: bytes,
          mediaType: mime,
        });
      } else {
        const { bytes, mime } = await fetchRemoteMedia(
          item.url,
          item.mimeType || "application/octet-stream",
        );
        parts.push({
          type: "file",
          data: bytes,
          mediaType: item.mimeType || mime,
          filename: item.fileName,
        });
      }
      continue;
    }

    if (isImage) {
      parts.push({
        type: "image",
        image: item.url,
        mediaType: item.mimeType,
      });
    } else {
      parts.push({
        type: "file",
        data: item.url,
        mediaType: item.mimeType,
        filename: item.fileName,
      });
    }
  }

  return parts;
}

async function historyToModelMessages(
  history: Array<{
    sender: string;
    content: string;
    media?: MessageInputMedia[];
  }>,
  provider: string,
  userId: string,
): Promise<ModelMessage[]> {
  const messages: ModelMessage[] = [];

  for (const m of history) {
    if (m.sender === "assistant") {
      messages.push({
        role: "assistant",
        content: m.content,
      });
      continue;
    }

    messages.push({
      role: "user",
      content: await buildUserContent(
        m.content,
        Array.isArray(m.media) ? (m.media as MessageInputMedia[]) : [],
        provider,
        userId,
      ),
    });
  }

  return messages;
}

function serializeMessage(doc: any) {
  return {
    _id: String(doc._id),
    conversationId: String(doc.conversationId),
    sender: doc.sender as IMessage["sender"],
    content: doc.content,
    media: (doc.media ?? []) as IMessageMediaItem[],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function writeSse(res: Response, payload: Record<string, unknown>) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export const createMessage = async (
  req: Request & { userId: string },
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const {
      content,
      provider,
      model,
      conversationId,
      media = [],
      documentation: documentationFromBody,
    } = req.body as {
      content: string;
      provider?: string;
      model?: string;
      conversationId?: string;
      media?: MessageInputMedia[];
      documentation?: string;
    };

    const db = await getConnection();
    const Conversation = getConversationsModel(db);
    const Message = getMessagesModel(db);
    let newConversationId: any = conversationId ?? null;
    let effectiveDocumentation = normalizeDocumentationSlug(
      documentationFromBody,
    );

    if (!conversationId) {
      const conversation = await Conversation.create({
        userId: req.userId,
        name: "New Conversation",
        documentation: effectiveDocumentation,
      });
      newConversationId = conversation._id;
    } else {
      const existing = await Conversation.findOne({
        _id: conversationId,
        userId: req.userId,
      }).select("documentation");
      if (!existing) {
        throw ApiError.notFound("Conversation not found");
      }
      effectiveDocumentation = normalizeDocumentationSlug(
        existing.documentation,
      );
    }

    if (!provider || !model) {
      throw ApiError.badRequest("provider, model and apiKey required");
    }

    const userMessage = await Message.create({
      conversationId: newConversationId,
      sender: "user",
      content,
      media,
    });

    const history = await Message.find({ conversationId: newConversationId })
      .sort({ createdAt: 1 })
      .lean();

    const needsFileModel = history.some(message => (message.media || []).some(item =>
      !mediaItemIsImage(item) && !mediaItemIsText(item)));
    const effectiveProvider = provider === 'groq' && needsFileModel ? 'google' : provider;
    if (effectiveProvider === 'google' && !process.env.GOOGLE_API_KEY) {
      throw ApiError.badRequest('PDF, audio, and video analysis requires a free-tier Gemini key in GOOGLE_API_KEY.');
    }
    const messages = await historyToModelMessages(
      history as Array<{ sender: string; content: string; media?: MessageInputMedia[] }>,
      effectiveProvider,
      req.userId,
    );
    const requestedModel = effectiveProvider !== provider
      ? (process.env.GOOGLE_MEDIA_MODEL_ID || 'gemini-3.5-flash-lite') : model;
    const modelIdForProvider = effectiveProvider === 'groq'
      ? resolveEffectiveGroqModelId(requestedModel, messages) : requestedModel;

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    writeSse(res, {
      type: "start",
      newConversationId,
      documentation: effectiveDocumentation,
      userMessage: serializeMessage(userMessage),
    });

    let fullText = "";

    const docName = effectiveDocumentation.charAt(0).toUpperCase() + effectiveDocumentation.slice(1);
    messages.unshift({
      role: "system",
      content: `You are an assistant specialized in ${docName} documentation. Only answer questions related to ${docName} documentation. If the question is not related to ${docName} documentation, respond with: "Please make another chat for that specific documentation to talk about it."`
    });

    const result = streamText({
      model: resolveModel(effectiveProvider, modelIdForProvider),
      messages,
    });

    try {
      for await (const part of result.fullStream) {
        if (part.type === 'error') throw part.error;
        if (part.type !== 'text-delta') continue;
        const delta = part.text;
        if (!delta) continue;

        fullText += delta;

        writeSse(res, {
          type: "data",
          text: delta,
        });
      }

      if (!fullText.trim()) throw new Error('The AI provider returned no text. Please try again.');
      const assistantContent = fullText;

      const assistantMessage = await Message.create({
        conversationId: newConversationId,
        sender: "assistant",
        content: assistantContent,
      });

      writeSse(res, {
        type: "done",
        assistantMessage: serializeMessage(assistantMessage),
      });

      res.end();
    } catch (streamErr) {
      writeSse(res, {
        type: "error",
        message:
          streamErr instanceof Error
            ? streamErr.message
            : "Generation failed",
      });
      res.end();
    }
  } catch (error) {
    next(error);
  }
};

export const getMessagesByConversation = async (
  req: Request & { userId: string },
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { conversationId } = req.params;

    if (!conversationId) {
      throw ApiError.badRequest("Conversation Id is required");
    }

    const dbConnection = await getConnection();
    const Conversation = getConversationsModel(dbConnection);
    const Message = getMessagesModel(dbConnection);

    const conversation = await Conversation.findOne({
      _id: conversationId,
      userId: req.userId,
    }).select("_id name documentation createdAt updatedAt");

    if (!conversation) {
      throw ApiError.notFound("Conversation not found");
    }

    const messages = await Message.find({
      conversationId: conversation._id,
    })
      .sort({ createdAt: 1 })
      .select("_id conversationId sender content media createdAt updatedAt");

    res
      .status(200)
      .json(
        ApiResponse.success(
          {
            messages: messages.map((m) => serializeMessage(m)),
            conversation: {
              _id: String(conversation._id),
              name: conversation.name,
              documentation: normalizeDocumentationSlug(
                conversation.documentation,
              ),
            },
          },
          "Messages retrieved successfully",
        ),
      );
  } catch (error) {
    next(error);
  }
};

