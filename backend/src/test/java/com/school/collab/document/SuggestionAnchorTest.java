package com.school.collab.document;

import com.school.collab.collab.store.VersionedOperation;
import com.school.collab.ot.Delta;
import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.assertEquals;

class SuggestionAnchorTest {
    private int map(Delta change) {
        return new SuggestionAnchor(3, List.of(new VersionedOperation(3, change))).map(2, 5, 2);
    }

    @Test void tracksUtf16OffsetsAndSeparateEditsAcrossVersions() {
        var window = new SuggestionAnchor(5, List.of(
                new VersionedOperation(3, new Delta().insert("📚\n")),
                new VersionedOperation(4, new Delta().retain(2).delete(1).retain(9).insert("书签")),
                new VersionedOperation(5, new Delta().retain(1).insert("志愿者").delete(2))));
        assertEquals(8, window.map(2, 5, 2));
        assertEquals(5, window.map(5, 5, 2));
        assertEquals(3, map(new Delta().retain(3).delete(2)));
        assertEquals(5, map(new Delta().retain(7).delete(2)));
    }

    @Test void rejectsAmbiguousEdgesInteriorAndSameTextReinsertion() {
        for (int pos : new int[]{5,6,7}) assertEquals(-1, map(new Delta().retain(pos).insert("0")));
        assertEquals(-1, map(new Delta().retain(4).delete(2)));
        assertEquals(-1, map(new Delta().retain(5).insert("24").delete(2)));
        assertEquals(-1, map(new Delta().retain(6).retain(1, Map.of("bold", true))));
        var window = new SuggestionAnchor(4, List.of(
                new VersionedOperation(3, new Delta().retain(5).delete(2)),
                new VersionedOperation(4, new Delta().retain(5).insert("24"))));
        assertEquals(-1, window.map(2, 5, 2));
    }

    @Test void gapsNeverUseMatchingTextAsFallback() {
        var gap = new SuggestionAnchor(5, List.of(
                new VersionedOperation(3, new Delta().insert("前")),
                new VersionedOperation(5, new Delta().insert("后"))));
        assertEquals(-1, gap.map(2, 5, 2));
        assertEquals(-1, gap.map(3, 5, 2));
        assertEquals(6, gap.map(4, 5, 2));
        assertEquals(-1, gap.map(6, 5, 2));
    }

    @Test void contextStopsAtParagraphBoundary() {
        var text = new Delta().insert("24人\n展台").insert("24", Map.of("bold", true)).insert("册绘本\n东厅");
        assertEquals(new SuggestionAnchor.Context("展台", "册绘本"),
                SuggestionAnchor.context(SuggestionAnchor.plainText(text), 6, 2));
    }
}
