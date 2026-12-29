-- region table
CREATE TEMP TABLE chunks (
    chunk_id text COLLATE "C" PRIMARY KEY,
    kb_id text NOT NULL,
    doc_id text NOT NULL,
    version text NOT NULL,
    live boolean NOT NULL,
    content text NOT NULL,
    embedding vector(512) NOT NULL
);
-- endregion table
