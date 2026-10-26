export interface FileReference {
  path: string;
  language: string;
  note: string;
}

export interface CodeBlock {
  language: string;
  filename?: string | undefined;
  code: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  fileReferences?: FileReference[] | undefined;
  codeBlocks?: CodeBlock[] | undefined;
  suggestedQuestions?: string[] | undefined;
  status: "sending" | "complete" | "error";
}

export interface Chat {
  id: string;
  title: string;
  repositoryId: string;
  branch: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}
