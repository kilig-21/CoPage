package com.school.collab.document;

import com.school.collab.collab.CollabException;
import com.school.collab.common.BizException;
import com.school.collab.ot.Delta;
import com.school.collab.ot.DeltaApply;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class SuggestionControllerTest {
    private Delta operation(Delta content, int start, String original, String replacement) {
        return SuggestionController.replacement(content, new SuggestionController.Proposal(
                UUID.randomUUID(), 4, start, original, replacement, "增设座位"));
    }

    @Test void usesExactUtf16OffsetAndPreservesFormatting() {
        var bold = Map.<String,Object>of("bold", true);
        var content = new Delta().insert("📖24\n").insert("24", bold).insert(" 人\n");
        var next = DeltaApply.apply(content, operation(content, 5, "24", "30"));
        assertEquals(new Delta().insert("📖24\n").insert("30", bold).insert(" 人\n").getOps(), next.getOps());
    }

    @Test void rejectsChangedAnchorAndParagraphBreaks() {
        var content = new Delta().insert("28\n24\n");
        assertThrows(CollabException.class, () -> operation(content, 0, "24", "30"));
        assertThrows(CollabException.class, () -> operation(content, 0, "28\n24", "30"));
        assertThrows(BizException.class, () -> operation(content, 3, "24", "30\n人"));
        assertThrows(BizException.class, () -> operation(content, 3, "24", "24"));
    }
}
