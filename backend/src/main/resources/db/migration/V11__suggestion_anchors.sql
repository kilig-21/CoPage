ALTER TABLE doc_suggestion
    ADD COLUMN context_before VARCHAR(100) NULL,
    ADD COLUMN context_after VARCHAR(100) NULL,
    ADD COLUMN accepted_revision BIGINT NULL,
    ADD UNIQUE KEY suggestion_accepted_revision (doc_id, accepted_revision);

-- Before range mapping, adoption always required an exact base revision.
UPDATE doc_suggestion SET accepted_revision = base_revision + 1 WHERE decision = 'accepted';
