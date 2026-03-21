export type FileNode = {
  name: string;
  relativePath: string;
  type: "file" | "directory";
  isSymlink: boolean;
  truncated: boolean;
  children?: FileNode[];
};

export type FilePreview = {
  relativePath: string;
  content: string;
  truncated: boolean;
};
