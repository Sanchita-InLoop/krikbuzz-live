import { useEffect, useRef, useState } from 'react';
import { getWsUrl } from '../lib/api';

/**
 * Auto-reconnecting WebSocket hook that tracks lastSeq and replays missed balls
 * using /ws?matchId=<id>&since=<lastSeq> on every reconnect.
 */
export function useMatchSocket(
  matchId,
  { enabled = true, initialLastSeq = 0, onBall, onCommentary, onScoreboard, onChat, onPredictionScored } = {}
) {
  const [status, setStatus] = useState('connecting');
  const [lastSeq, setLastSeq] = useState(initialLastSeq);
  const [reconnectCount, setReconnectCount] = useState(0);

  const lastSeqRef = useRef(initialLastSeq);
  const handlersRef = useRef({
    onBall,
    onCommentary,
    onScoreboard,
    onChat,
    onPredictionScored,
  });

  useEffect(() => {
    handlersRef.current = {
      onBall,
      onCommentary,
      onScoreboard,
      onChat,
      onPredictionScored,
    };
  }, [onBall, onCommentary, onScoreboard, onChat, onPredictionScored]);

  useEffect(() => {
    if (initialLastSeq > lastSeqRef.current) {
      lastSeqRef.current = initialLastSeq;
      setLastSeq(initialLastSeq);
    }
  }, [initialLastSeq]);

  useEffect(() => {
    if (!enabled || !matchId) return undefined;

    let active = true;
    let ws = null;
    let retryTimer = null;
    let attempt = 0;

    function connect() {
      if (!active) return;

      const isReconnect = attempt > 0;
      setStatus(isReconnect ? 'reconnecting' : 'connecting');

      const url = getWsUrl(matchId, lastSeqRef.current);
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (!active) {
          ws.close();
          return;
        }
        if (attempt > 0) {
          setReconnectCount((c) => c + 1);
        }
        attempt = 0;
        setStatus('connected');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          const seq = Number(msg.seq);
          if (Number.isFinite(seq) && seq > lastSeqRef.current) {
            lastSeqRef.current = seq;
            setLastSeq(seq);
          }
          handlersRef.current.onBall?.(msg);
        } else if (msg.type === 'commentary') {
          handlersRef.current.onCommentary?.(msg);
        } else if (msg.type === 'scoreboard') {
          handlersRef.current.onScoreboard?.(msg.scoreboard);
        } else if (msg.type === 'chat') {
          handlersRef.current.onChat?.(msg.message);
        } else if (msg.type === 'prediction_scored') {
          handlersRef.current.onPredictionScored?.(msg);
        }
      };

      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };

      ws.onclose = () => {
        if (!active) return;
        scheduleReconnect();
      };
    }

    function scheduleReconnect() {
      if (!active) return;
      attempt += 1;
      setStatus('reconnecting');
      const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000);
      retryTimer = window.setTimeout(connect, delay);
    }

    connect();

    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
      setStatus('disconnected');
    };
  }, [matchId, enabled]);

  return { status, lastSeq, reconnectCount };
}
