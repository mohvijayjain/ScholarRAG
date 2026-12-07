// Shapes returned by the ScholarRAG FastAPI backend (app/api).

export interface DocumentItem {
  id: number;
  document_id: string;
  filename: string;
  chunks: number;
  upload_date: string;
  status: string;
}

export interface DocumentsResponse {
  documents: DocumentItem[];
}

export interface ChatRequest {
  question: string;
  /** null = search every paper */
  document_ids: string[] | null;
}

export interface Source {
  paper: string | null;
  section: string | null;
  page: number | null;
}

export interface ChatResponse {
  answer: string;
  sources: Source[];
}

/** `document` from POST /upload. Success and duplicate have different shapes. */
export type UploadedDocument =
  | {
      status: "success";
      filename: string;
      document_id: string;
      chunks: number;
    }
  | {
      status: "already_exists";
      message: string;
    }
  | ({ status: string } & Record<string, unknown>);

export interface UploadResponse {
  status: string;
  message: string;
  document: UploadedDocument;
}

/** Error body FastAPI returns for HTTPException */
export interface ApiErrorBody {
  detail: string;
}
