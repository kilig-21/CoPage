package com.school.collab.document;

import com.school.collab.collab.persist.DocumentPersistence;
import com.school.collab.collab.store.VersionedOperation;
import com.school.collab.ot.Delta;
import java.util.ArrayList;
import java.util.List;

/** One immutable, bounded history window shared by the suggestions in a response. */
record SuggestionAnchor(long revision, List<VersionedOperation> history) {
    private static final int OP_LIMIT = 2_000;
    private static final long BYTE_LIMIT = 16L * 1024 * 1024;

    static SuggestionAnchor load(DocumentPersistence persistence, long id, long from, long through) {
        if (from >= through) return new SuggestionAnchor(through, List.of());
        long cursor = Math.max(Math.max(from, through - OP_LIMIT), persistence.minimumRevision(id));
        var entries = new ArrayList<VersionedOperation>();
        long bytes = 0;
        while (cursor < through) {
            var batch = persistence.operationsBatch(id, cursor, through, 128);
            bytes += batch.bytes();
            if (bytes > BYTE_LIMIT || batch.operations().isEmpty()) return new SuggestionAnchor(through, List.of());
            for (var entry : batch.operations()) {
                if (entry.revision() <= cursor || entry.revision() > through) return new SuggestionAnchor(through, List.of());
                cursor = entry.revision();
                entries.add(entry);
            }
        }
        return new SuggestionAnchor(through, List.copyOf(entries));
    }

    // Offsets refer to UTF-16 units in each operation's input. Never search for a matching string.
    int map(long base, int start, int length) {
        if (base < 0 || base > revision || revision - base > history.size() || start < 0 || length <= 0) return -1;
        for (int i = history.size() - (int)(revision - base); i < history.size(); i++) {
            var entry = history.get(i);
            if (entry.revision() != ++base) return -1;
            start = advance(entry.operation(), start, length);
            if (start < 0) return -1;
        }
        return start;
    }

    private static int advance(Delta change, int start, int length) {
        long end = (long) start + length;
        long cursor = 0, shift = 0;
        for (var op : change.getOps()) {
            if (op.isInsert()) {
                // Text touching either edge may extend a number or change its meaning.
                if (cursor >= start && cursor <= end) return -1;
                if (cursor < start) shift += op.length();
            } else {
                long next = cursor + op.length();
                if (op.isDelete() || op.getAttributes() != null) {
                    if (cursor < end && next > start) return -1;
                    if (op.isDelete() && next <= start) shift -= op.length();
                }
                cursor = next;
            }
        }
        long result = start + shift;
        return result < 0 || result + length > Integer.MAX_VALUE ? -1 : (int) result;
    }

    record Context(String before, String after) {}

    static String plainText(Delta content) {
        StringBuilder text = new StringBuilder();
        for (var op : content.getOps()) text.append(op.isTextInsert() ? op.text() : "\uFFFC");
        return text.toString();
    }

    static Context context(String text, int start, int length) {
        int end = start + length;
        int left = Math.max(0, start - 36);
        int right = Math.min(text.length(), end + 36);
        if (left > 0 && Character.isLowSurrogate(text.charAt(left))) left++;
        if (right < text.length() && Character.isLowSurrogate(text.charAt(right))) right--;
        var before = text.substring(left, start);
        var after = text.substring(end, right);
        return new Context(before.substring(before.lastIndexOf('\n') + 1),
                after.contains("\n") ? after.substring(0, after.indexOf('\n')) : after);
    }
}
