package com.school.collab.collab.ws;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.school.collab.collab.service.DocRevService;
import com.school.collab.collab.presence.RedisPresenceStore;
import com.school.collab.common.BizException;
import com.school.collab.common.ErrorCode;
import com.school.collab.document.DocumentService;
import com.school.collab.collab.store.VersionedOperation;
import com.school.collab.ot.Delta;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import com.school.collab.auth.AccountSessions;
import org.mockito.ArgumentCaptor;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.CloseStatus;

import java.util.Map;
import java.util.List;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class CollabWebSocketHandlerTest {
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final DocRevService revisions = mock(DocRevService.class);
    private final DocumentService documents = mock(DocumentService.class);
    private final WsSessionRegistry registry = mock(WsSessionRegistry.class);
    private final WsSender sender = mock(WsSender.class);
    private final CollabEventBus eventBus = mock(CollabEventBus.class);
    private final RedisPresenceStore presence = mock(RedisPresenceStore.class);
    private final AccountSessions accounts = mock(AccountSessions.class);
    @BeforeEach void validSessions() { when(accounts.isCurrent(anyLong(), anyLong(), anyString())).thenReturn(true); }
    private WebSocketSession session() {
        var session=mock(WebSocketSession.class);
        when(session.getAttributes()).thenReturn(Map.of(WsHandshakeInterceptor.USER_ID,2L,WsHandshakeInterceptor.NICKNAME,"testB", WsHandshakeInterceptor.TOKEN_EXPIRES_AT, Long.MAX_VALUE, WsHandshakeInterceptor.SESSION_KEY, "session-key"));
        return session;
    }
    private final CollabWebSocketHandler handler =
            new CollabWebSocketHandler(
                    objectMapper, revisions, documents, registry, sender, eventBus, presence, accounts);

    @Test
    void expiredTokenCannotSendAnyCollaborationMessage() throws Exception {
        for (String type : List.of("join", "op", "history_request", "cursor", "ping")) {
            var session = session();
            when(session.getAttributes()).thenReturn(Map.of(
                    WsHandshakeInterceptor.USER_ID, 2L, WsHandshakeInterceptor.TOKEN_EXPIRES_AT, 0L));
            handler.handleTextMessage(session, new TextMessage("{\"type\":\"" + type + "\"}"));
            verify(sender).send(eq(session), argThat(message -> message.path("code").asInt() == 401));
            verify(session).close(CloseStatus.POLICY_VIOLATION);
        }
        verifyNoInteractions(accounts, revisions, documents, registry, eventBus, presence);
    }
    @Test
    void missingExpirationMetadataCannotEnterJoin() throws Exception {
        var session = session();
        when(session.getAttributes()).thenReturn(Map.of(WsHandshakeInterceptor.USER_ID, 2L));
        handler.handleTextMessage(session, new TextMessage("{\"type\":\"join\",\"docId\":5}"));
        verify(sender).send(eq(session), argThat(message -> message.path("code").asInt() == 401));
        verify(session).close(CloseStatus.POLICY_VIOLATION);
        verifyNoInteractions(accounts, revisions, documents, registry, eventBus, presence);
    }
    @Test
    void revokedCredentialCannotSendAnyCollaborationMessage() throws Exception {
        when(accounts.isCurrent(2L,0L,"session-key")).thenReturn(false);
        for(String type:List.of("join","op","history_request","cursor","ping")) {
            var session=session();
            handler.handleTextMessage(session,new TextMessage("{\"type\":\""+type+"\"}"));
            verify(sender).send(eq(session),argThat(message->message.path("code").asInt()==401));
            verify(session).close(CloseStatus.POLICY_VIOLATION);
        }
        verifyNoInteractions(revisions,documents,registry,eventBus,presence);
    }

    @Test
    void unsupportedEmbedIsRejectedBeforeRevisionOrPersistence() throws Exception {
        WebSocketSession session = session();
        when(registry.require(session)).thenReturn(new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB"));
        when(documents.permissionFor(5L, 2L)).thenReturn(2);
        handler.handleTextMessage(session, new TextMessage("""
                {"type":"op","docId":5,"clientId":"test-client","opId":"op-1","baseRevision":0,
                 "op":{"ops":[{"insert":{"unsupported":"qa"}}]}}
                """));
        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        assertEquals(400, response.getValue().path("code").asInt());
        verifyNoInteractions(revisions, eventBus);
    }

    @Test
    void objectRetainIsRejectedWithCode400BeforePersistence() throws Exception {
        var session = session();
        when(registry.require(session)).thenReturn(new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB"));
        when(documents.permissionFor(5L, 2L)).thenReturn(2);
        handler.handleTextMessage(session, new TextMessage("""
                {"type":"op","docId":5,"clientId":"test-client","baseRevision":0,
                 "op":{"ops":[{"retain":{"image":{"alt":"new"}}}]}}
                """));
        verify(sender).send(eq(session), argThat(reply -> reply.path("type").asText().equals("error")
                && reply.path("code").asInt() == 400));
        verifyNoInteractions(revisions, eventBus);
    }

    @Test
    void unsupportedPendingOperationCannotEnterReconnectRecovery() throws Exception {
        WebSocketSession session = session();
        when(session.getAttributes()).thenReturn(Map.of(
                WsHandshakeInterceptor.USER_ID, 2L, WsHandshakeInterceptor.NICKNAME, "testB", WsHandshakeInterceptor.TOKEN_EXPIRES_AT, Long.MAX_VALUE, WsHandshakeInterceptor.SESSION_KEY, "session-key"));
        handler.handleTextMessage(session, new TextMessage("""
                {"type":"join","docId":5,"clientId":"test-client","lastRevision":0,"syncId":"sync-1",
                 "pendingOpId":"op-1","pendingBaseRevision":0,
                 "pendingOp":{"ops":[{"insert":{"unsupported":"qa"}}]}}
                """));
        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        assertEquals(400, response.getValue().path("code").asInt());
        verifyNoInteractions(revisions, registry, eventBus);
    }

    @Test
    void joinOnlyRegistersLocalSubscriptionInsideTheServiceCallback() throws Exception {
        WebSocketSession session = session();
        when(session.getAttributes()).thenReturn(Map.of(
                WsHandshakeInterceptor.USER_ID, 2L, WsHandshakeInterceptor.NICKNAME, "testB", WsHandshakeInterceptor.TOKEN_EXPIRES_AT, Long.MAX_VALUE, WsHandshakeInterceptor.SESSION_KEY, "session-key"));
        WsSessionRegistry.SessionInfo info = new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB");
        when(registry.register(session, 5L, "test-client", 2L, "testB")).thenReturn(info);
        when(registry.current(session)).thenReturn(null, info, info);
        when(session.isOpen()).thenReturn(true);
        doAnswer(invocation -> {
            verify(registry, never()).register(any(), anyLong(), anyString(), anyLong(), anyString());
            DocRevService.PendingOperation pending = invocation.getArgument(4);
            assertEquals("op-1", pending.opId());
            Consumer<DocRevService.JoinState> callback = invocation.getArgument(5);
            var state = new DocRevService.JoinState(1, new Delta().insert("X\n"), true,
                    List.of(new VersionedOperation(1, new Delta().insert("X"))), 1L);
            callback.accept(state);
            verify(registry).register(session, 5L, "test-client", 2L, "testB");
            verifyNoInteractions(sender, eventBus, presence);
            return state;
        }).when(revisions).joinState(eq(5L), eq(0L), eq(2L), eq("test-client"), any(), any());

        handler.handleTextMessage(session, new TextMessage("""
                {"type":"join","docId":5,"clientId":"test-client","lastRevision":0,
                 "syncId":"sync-1","pendingOpId":"op-1","pendingBaseRevision":0,
                 "pendingOp":{"ops":[{"insert":"X"}]}}
                """));

        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        JsonNode sync = response.getValue();
        assertEquals("sync", sync.path("type").asText());
        assertEquals("sync-1", sync.path("syncId").asText());
        assertEquals(true, sync.path("historyComplete").asBoolean());
        assertEquals(1, sync.path("pendingCommittedRevision").asLong());
        assertEquals("X", sync.path("history").get(0).path("op").path("ops").get(0).path("insert").asText());
    }

    @Test
    void joinOmitsContentOnlyForAnOptedInMatchingSnapshot() throws Exception {
        for (long lastRevision : List.of(0L, 4L)) {
            for (boolean reuseSnapshot : List.of(false, true)) {
                reset(registry, sender);
                var session = session();
                var info = new WsSessionRegistry.SessionInfo("snapshot-session", session, 5L, "test-client", 2L, "testB");
                when(session.isOpen()).thenReturn(true);
                when(registry.current(session)).thenReturn(null, info, info);
                when(documents.permissionFor(5L, 2L)).thenReturn(2);
                when(revisions.joinState(eq(5L), eq(lastRevision), eq(2L), eq("test-client"), isNull(), any()))
                        .thenAnswer(invocation -> {
                            var state = new DocRevService.JoinState(4, new Delta().insert("已保存正文\n"),
                                    true, List.of(), null);
                            Consumer<DocRevService.JoinState> register = invocation.getArgument(5);
                            register.accept(state);
                            return state;
                        });
                var join = objectMapper.createObjectNode().put("type", "join").put("docId", 5L)
                        .put("clientId", "test-client").put("lastRevision", lastRevision).put("syncId", "snapshot-sync");
                if (reuseSnapshot) join.put("reuseSnapshot", true);

                handler.handleTextMessage(session, new TextMessage(objectMapper.writeValueAsString(join)));

                var response = ArgumentCaptor.forClass(JsonNode.class);
                verify(sender).send(eq(session), response.capture());
                JsonNode sync = response.getValue();
                boolean expectedReuse = reuseSnapshot && lastRevision == 4;
                assertEquals("sync", sync.path("type").asText());
                assertEquals("snapshot-sync", sync.path("syncId").asText());
                assertEquals(2, sync.path("permission").asInt());
                assertEquals(lastRevision, sync.path("fromRevision").asLong());
                assertEquals(4, sync.path("revision").asLong());
                assertEquals(expectedReuse, sync.path("snapshotUnchanged").asBoolean());
                assertEquals(!expectedReuse, sync.has("content"));
            }
        }
    }

    @Test
    void failedHistoryPageIsCorrelatedAndPendingReceiptUsesAuthenticatedIdentity() throws Exception {
        var session = session();
        when(registry.require(session)).thenReturn(new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB"));
        when(revisions.historyPage(eq(5L), eq(0L), eq(1L), eq(2L), eq("test-client"), any()))
                .thenThrow(new com.school.collab.collab.CollabException(40903, "追赶历史缺失"));

        handler.handleTextMessage(session, new TextMessage("""
                {"type":"history_request","docId":5,"afterRevision":0,"throughRevision":1,"syncId":"request-1",
                 "pendingOpId":"op-1","pendingBaseRevision":0,"pendingOp":{"ops":[{"insert":"X"}]}}
                """));

        verify(sender).send(eq(session), argThat(reply -> reply.path("code").asInt() == 40903
                && reply.path("syncId").asText().equals("request-1")));
        verify(revisions).historyPage(eq(5L), eq(0L), eq(1L), eq(2L), eq("test-client"),
                argThat(pending -> pending.opId().equals("op-1")));
    }

    @Test
    void unauthorizedUserCannotJoinDocument() throws Exception {
        WebSocketSession session = session();
        when(session.getAttributes()).thenReturn(Map.of(
                WsHandshakeInterceptor.USER_ID, 2L,
                WsHandshakeInterceptor.NICKNAME, "测试用户 B", WsHandshakeInterceptor.TOKEN_EXPIRES_AT, Long.MAX_VALUE, WsHandshakeInterceptor.SESSION_KEY, "session-key"));
        when(documents.permissionFor(5L, 2L)).thenThrow(new BizException(ErrorCode.FORBIDDEN));

        handler.handleTextMessage(session,
                new TextMessage("{\"type\":\"join\",\"docId\":5,\"clientId\":\"test-client\",\"lastRevision\":0}"));

        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        assertEquals("error", response.getValue().get("type").asText());
        assertEquals(403, response.getValue().get("code").asInt());
        verify(registry, never()).register(any(), anyLong(), anyString(), anyLong(), anyString());
    }

    @Test
    void readOnlyCollaboratorCannotSubmitOperation() throws Exception {
        WebSocketSession session = session();
        WsSessionRegistry.SessionInfo info = new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB");
        when(registry.require(session)).thenReturn(info);
        when(documents.permissionFor(5L, 2L)).thenReturn(1);

        handler.handleTextMessage(session,
                new TextMessage("{\"type\":\"op\",\"docId\":5,\"clientId\":\"test-client\","
                        + "\"baseRevision\":0,\"op\":{\"ops\":[{\"insert\":\"X\"}]}}"));

        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        assertEquals(403, response.getValue().get("code").asInt());
        verifyNoInteractions(revisions);
    }

    @Test
    void repeatedOperationOnlyResendsTheOriginalAck() throws Exception {
        WebSocketSession session = session();
        WsSessionRegistry.SessionInfo info = new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "testB");
        when(registry.require(session)).thenReturn(info);
        when(documents.permissionFor(5L, 2L)).thenReturn(2);
        when(revisions.commit(eq(5L), eq(0L), any(), eq(2L), eq("test-client"),
                eq("op-1"), any())).thenReturn(new DocRevService.CommitResult(3, null, false));

        handler.handleTextMessage(session,
                new TextMessage("{\"type\":\"op\",\"docId\":5,\"clientId\":\"test-client\","
                        + "\"opId\":\"op-1\",\"baseRevision\":0,"
                        + "\"op\":{\"ops\":[{\"insert\":\"X\"}]}}"));

        ArgumentCaptor<JsonNode> response = ArgumentCaptor.forClass(JsonNode.class);
        verify(sender).send(eq(session), response.capture());
        assertEquals("ack", response.getValue().get("type").asText());
        assertEquals("op-1", response.getValue().get("opId").asText());
        assertEquals(3, response.getValue().get("revision").asInt());
        verifyNoInteractions(eventBus);
    }

    @Test
    void cursorUsesAuthenticatedNicknameAndSupportsHide() throws Exception {
        WebSocketSession session = session();
        WsSessionRegistry.SessionInfo info = new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "测试用户 B");
        when(registry.require(session)).thenReturn(info);

        handler.handleTextMessage(session, new TextMessage("""
                {"type":"cursor","docId":5,"index":3,"length":1,"visible":false}
                """));

        ArgumentCaptor<JsonNode> message = ArgumentCaptor.forClass(JsonNode.class);
        verify(eventBus).publish(eq(5L), eq("session-1"), message.capture());
        assertEquals("test-client", message.getValue().path("clientId").asText());
        assertEquals("测试用户 B", message.getValue().path("nickname").asText());
        assertEquals(false, message.getValue().path("visible").asBoolean());
        assertEquals(3, message.getValue().path("index").asInt());
        assertEquals(1, message.getValue().path("length").asInt());
    }

    @Test
    void leavingSessionBroadcastsCursorHide() {
        WebSocketSession session = session();
        WsSessionRegistry.SessionInfo info = new WsSessionRegistry.SessionInfo(
                "session-1", session, 5L, "test-client", 2L, "测试用户 B");
        when(registry.current(session)).thenReturn(info);

        handler.afterConnectionClosed(session, CloseStatus.NORMAL);

        ArgumentCaptor<JsonNode> messages = ArgumentCaptor.forClass(JsonNode.class);
        verify(eventBus).publish(eq(5L), eq("session-1"), messages.capture());
        assertEquals("cursor", messages.getValue().path("type").asText());
        assertEquals(false, messages.getValue().path("visible").asBoolean());
        assertEquals("test-client", messages.getValue().path("clientId").asText());
        verify(presence).leave(info, eventBus.instanceId());
    }
}
