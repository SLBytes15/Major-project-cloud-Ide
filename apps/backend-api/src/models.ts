import { Schema, model } from "mongoose";

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    passwordHash: { type: String, required: false },
    oauthProviders: {
      github: { type: String, required: false },
      google: { type: String, required: false }
    }
  },
  { timestamps: true }
);

const collaboratorSchema = new Schema(
  {
    userId: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ["editor", "viewer"], required: true }
  },
  { _id: false }
);

const workspaceSchema = new Schema(
  {
    ownerId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    collaborators: { type: [collaboratorSchema], default: [] },
    templateId: {
      type: Schema.Types.ObjectId,
      ref: "EnvironmentTemplate",
      default: null
    }
  },
  { timestamps: true }
);

workspaceSchema.index({ ownerId: 1, updatedAt: -1 });
workspaceSchema.index({ "collaborators.userId": 1, updatedAt: -1 });

const fileNodeSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true
    },
    parentId: {
      type: Schema.Types.ObjectId,
      ref: "FileNode",
      default: null
    },
    name: { type: String, required: true, maxlength: 255 },
    kind: { type: String, enum: ["file", "directory"], required: true }
  },
  { timestamps: true }
);

fileNodeSchema.index(
  { workspaceId: 1, parentId: 1, name: 1 },
  { unique: true }
);

const environmentTemplateSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    language: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    enabled: { type: Boolean, default: false, required: true }
  },
  { timestamps: true }
);

const executionJobSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    requesterId: { type: String, required: true, index: true },
    templateId: {
      type: Schema.Types.ObjectId,
      ref: "EnvironmentTemplate",
      required: false,
      default: null
    },
    language: { type: String, required: false },
    status: {
      type: String,
      enum: ["queued", "running", "succeeded", "failed", "cancelled"],
      default: "queued",
      required: true
    },
    exitCode: { type: Number, default: undefined }
  },
  { timestamps: true }
);

executionJobSchema.index({ workspaceId: 1, createdAt: -1 });

export const User = model("User", userSchema);
export const Workspace = model("Workspace", workspaceSchema);
export const FileNode = model("FileNode", fileNodeSchema);
export const EnvironmentTemplate = model("EnvironmentTemplate", environmentTemplateSchema);
export const ExecutionJob = model("ExecutionJob", executionJobSchema);
