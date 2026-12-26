package com.school.collab.document;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.school.collab.collab.CollabException;
import com.school.collab.collab.persist.DocumentPersistence;
import com.school.collab.collab.service.DocRevService;
import com.school.collab.collab.ws.CollabEventBus;
import com.school.collab.common.*;
import com.school.collab.ot.Delta;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/doc/{id}/suggestions")
public class SuggestionController {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final DocumentService permissions;
    private final DocRevService revisions;
    private final DocumentPersistence persistence;
    private final CollabEventBus events;
    private final ObjectMapper mapper;

    public SuggestionController(JdbcTemplate db, TransactionTemplate tx, DocumentService permissions,
                                DocRevService revisions, CollabEventBus events, ObjectMapper mapper,
                                DocumentPersistence persistence) {
        this.db = db;
        this.tx = tx;
        this.permissions = permissions;
        this.revisions = revisions;
        this.persistence = persistence;
        this.events = events;
        this.mapper = mapper;
    }

    public record Proposal(@NotNull UUID requestId, @PositiveOrZero long revision, @PositiveOrZero int start,
                           @NotBlank @Size(max=500) String original, @NotBlank @Size(max=500) String replacement,
                           @NotNull @Size(max=500) String reason) {}
    public record Review(long id, String author, Proposal proposal, String decision,
                         String before, String after, Long mappedRevision, Integer mappedStart) {}

    private long editor(long id) {
        Long user = UserContext.getUserId();
        if (user == null) throw new BizException(ErrorCode.UNAUTHORIZED);
        if (permissions.permissionFor(id, user) != 2) throw new BizException(ErrorCode.FORBIDDEN);
        return user;
    }

    private void lock(long id, long user, boolean ownerOnly) {
        var owners = db.queryForList("SELECT owner_id FROM document WHERE id=? AND is_deleted=0 FOR UPDATE",
                Long.class, id);
        if (owners.isEmpty() || (owners.getFirst() != user && (ownerOnly ||
                db.queryForList("SELECT permission FROM doc_collaborator WHERE doc_id=? AND user_id=? AND permission=2 FOR UPDATE",
                        Integer.class, id, user).isEmpty()))) throw new BizException(ErrorCode.FORBIDDEN);
    }

    private List<Review> read(long id, String filter, Object... args) {
        return db.query("""
                SELECT s.*, COALESCE(NULLIF(u.nickname,''),u.username) AS author
                FROM doc_suggestion s JOIN `user` u ON u.id=s.author_id
                WHERE s.doc_id=?
                """ + filter, ps -> {
            ps.setLong(1, id);
            for (int i=0; i<args.length; i++) ps.setObject(i+2, args[i]);
        }, (r,n) -> new Review(r.getLong("id"), r.getString("author"),
                new Proposal(UUID.fromString(r.getString("request_id")), r.getLong("base_revision"),
                        r.getInt("start_pos"), r.getString("original_text"), r.getString("proposed_text"),
                        r.getString("reason")), r.getString("decision"),
                r.getString("context_before"), r.getString("context_after"), null, null));
    }

    @GetMapping
    public Result<List<Review>> list(@PathVariable long id) {
        editor(id);
        var rows = read(id, " ORDER BY s.id DESC");
        var first = rows.stream().filter(row -> row.decision().equals("pending"))
                .mapToLong(row -> row.proposal().revision()).min();
        if (first.isEmpty()) return Result.ok(rows);
        var current = revisions.snapshot(id);
        var window = SuggestionAnchor.load(persistence, id, first.getAsLong(), current.revision());
        String text = SuggestionAnchor.plainText(current.content());
        editor(id);
        return Result.ok(rows.stream().map(row -> project(row, window, text)).toList());
    }

    private static Review project(Review row, SuggestionAnchor window, String text) {
        if (!row.decision().equals("pending")) return row;
        Proposal p = row.proposal();
        int start = window.map(p.revision(), p.start(), p.original().length());
        String before = row.before(), after = row.after();
        if (start >= 0 && text.startsWith(p.original(), start)) {
            var context = SuggestionAnchor.context(text, start, p.original().length());
            before = context.before();
            after = context.after();
        } else {
            start = -1;
        }
        return new Review(row.id(), row.author(), p, row.decision(), before, after,
                window.revision(), start < 0 ? null : start);
    }

    private static Proposal at(Proposal p, int start, long revision) {
        return new Proposal(p.requestId(), revision, start, p.original(), p.replacement(), p.reason());
    }

    static Delta replacement(Delta content, Proposal p) {
        if (p.original().equals(p.replacement()) || p.replacement().matches("(?s).*[\\r\\n\\x00].*"))
            throw new BizException(ErrorCode.PARAM_ERROR);
        int offset = p.start();
        for (var op : content.getOps()) {
            if (offset >= op.length()) {
                offset -= op.length();
                continue;
            }
            if (!op.isTextInsert() || !op.text().startsWith(p.original(), offset)
                    || p.original().contains("\n") || p.original().contains("\r")
                    || Character.isLowSurrogate(p.original().charAt(0))
                    || Character.isHighSurrogate(p.original().charAt(p.original().length()-1))) break;
            var delta = new Delta();
            if (p.start() > 0) delta.retain(p.start());
            return delta.insert(p.replacement(), op.getAttributes()).delete(p.original().length());
        }
        throw new CollabException(40902, "原文已变或跨越格式，请重新选择同一格式的文字");
    }

    @PostMapping
    public Result<Void> propose(@PathVariable long id, @Valid @RequestBody Proposal p) {
        long user = editor(id);
        revisions.inspect(id, current -> tx.execute(status -> {
            lock(id, user, false);
            var existing = read(id, " AND author_id=? AND request_id=?", user, p.requestId().toString());
            if (!existing.isEmpty()) {
                if (!existing.getFirst().proposal().equals(p)) throw new BizException(ErrorCode.PARAM_ERROR);
                return null;
            }
            if (current.revision() != p.revision()) throw new CollabException(40902, "正文已变，请重新选句");
            replacement(current.content(), p);
            var context = SuggestionAnchor.context(SuggestionAnchor.plainText(current.content()), p.start(), p.original().length());
            db.update("""
                    INSERT INTO doc_suggestion(doc_id,author_id,request_id,base_revision,start_pos,original_text,
                                               proposed_text,reason,context_before,context_after)
                    VALUES(?,?,?,?,?,?,?,?,?,?)
                    """, id,user,p.requestId().toString(),p.revision(),p.start(),p.original(),p.replacement(),p.reason(),
                    context.before(),context.after());
            return null;
        }));
        return Result.ok(null);
    }

    private void decide(long id, long key, long user, String decision, Long acceptedRevision) {
        lock(id, user, true);
        if (db.update("UPDATE doc_suggestion SET decision=?,accepted_revision=? WHERE doc_id=? AND id=? AND decision='pending'",
                decision,acceptedRevision,id,key) != 1) throw new CollabException(40902, "建议已处理，请查看最新决定");
    }

    @PostMapping("/{key}/{decision}")
    public Result<Void> review(@PathVariable long id, @PathVariable long key, @PathVariable String decision,
                               @RequestParam(required=false) Long expectedRevision) {
        long user = editor(id);
        if (!List.of("accepted","rejected").contains(decision)) throw new BizException(ErrorCode.PARAM_ERROR);
        var review = tx.execute(status -> {
            lock(id, user, true);
            var row = read(id, " AND s.id=?", key).stream().findFirst()
                    .orElseThrow(() -> new BizException(ErrorCode.NOT_FOUND));
            if (row.decision().equals(decision)) return null;
            if (!row.decision().equals("pending")) throw new CollabException(40902, "建议已处理");
            if (decision.equals("rejected")) {
                decide(id,key,user,decision,null);
                return null;
            }
            return row;
        });
        if (review != null) {
            var p = review.proposal();
            long expected = expectedRevision == null ? revisions.currentRevision(id) : expectedRevision;
            revisions.acceptSuggestion(id, expected, user, current -> {
                var window = SuggestionAnchor.load(persistence, id, p.revision(), expected);
                int start = window.map(p.revision(), p.start(), p.original().length());
                if (start < 0) throw new CollabException(40902, "原句已变或历史不完整，请重新选句");
                return replacement(current, at(p, start, expected));
            }, () -> decide(id,key,user,decision,expected + 1), committed -> {
                var op = mapper.createObjectNode().put("type","op").put("docId",id)
                        .put("originClientId","suggestion-api").put("opId","accept-"+key)
                        .put("revision",committed.revision());
                op.put("suggestionAccepted", true);
                op.set("op", mapper.valueToTree(committed.operation()));
                events.publish(id,"",op);
            });
        }
        return Result.ok(null);
    }
}
