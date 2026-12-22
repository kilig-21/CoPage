CREATE TABLE doc_suggestion (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    doc_id BIGINT NOT NULL,
    author_id BIGINT NOT NULL,
    request_id CHAR(36) NOT NULL,
    base_revision BIGINT NOT NULL,
    start_pos INT NOT NULL,
    original_text VARCHAR(500) NOT NULL,
    proposed_text VARCHAR(500) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    decision VARCHAR(12) NOT NULL DEFAULT 'pending',
    UNIQUE KEY suggestion_request (doc_id, author_id, request_id),
    KEY suggestion_list (doc_id, id)
);
