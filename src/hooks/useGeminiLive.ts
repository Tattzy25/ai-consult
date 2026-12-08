import { useCallback, useEffect, useRef, useState } from "react";
import {
  AGENT_PROFILE_URL,
  executeMcpTool,
  getStoreDomain,
  getStoreMcpUrl,
  mcpTools
} from "../lib/mcpTools";

const TOKEN_ENDPOINT = "/api/token";
const MODEL_NAME = "gemini-3.8-live";

function trimForModel(toolName: string, raw: unknown): unknown {
  if (toolName !== "tools_call" || !raw || typeof raw !== "object") return raw;
  const rpc = raw as { result?: { structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> } };
  const payload = rpc.result?.structuredContent
    ? { ...rpc.result.structuredContent }
    : rpc.result?.content?.[0]?.text
      ? JSON.parse(rpc.result.content[0].text)
      : raw;

  if (payload && typeof payload === "object") {
    const clean = { ...(payload as Record<string, unknown>) };
    delete clean.ucp;
    delete clean.payment_handlers;
    for (const key of ["cart", "checkout"]) {
      if (clean[key] && typeof clean[key] === "object") {
        const sub = { ...(clean[key] as Record<string, unknown>) };
        delete sub.ucp;
        delete sub.payment_handlers;
        clean[key] = sub;
      }
    }
    return clean;
  }
  return payload;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function useGeminiLive(
  systemInstructionText: string,
  onToolResult?: (name: string, result: unknown) => void
) {
  const [status, setStatus] = useState<"idle" | "connecting" | "connected">("idle");
  const [isMuted, setIsMuted] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"user" | "environment">("user");
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [micVolume, setMicVolume] = useState(0);
  const [isUserTalking, setIsUserTalking] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const outputNodeRef = useRef<AudioWorkletNode | null>(null);
  const videoTimerRef = useRef<number | null>(null);
  const onToolResultRef = useRef(onToolResult);
  onToolResultRef.current = onToolResult;

  const disconnect = useCallback(() => {
    if (videoTimerRef.current !== null) {
      clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (captureCtxRef.current) {
      captureCtxRef.current.close();
      captureCtxRef.current = null;
    }
    if (playbackCtxRef.current) {
      playbackCtxRef.current.close();
      playbackCtxRef.current = null;
    }
    outputNodeRef.current = null;
    setIsAudioPlaying(false);
    setIsUserTalking(false);
    setMicVolume(0);
    setIsMuted(false);
    setStatus("idle");
  }, []);

  const sendIntentText = useCallback((text: string) => {
    const websocket = wsRef.current;
    if (websocket && websocket.readyState === WebSocket.OPEN) {
      websocket.send(JSON.stringify({ realtimeInput: { text } }));
    }
  }, []);

  const sendAudioChunk = useCallback((buffer: ArrayBuffer) => {
    const websocket = wsRef.current;
    if (websocket && websocket.readyState === WebSocket.OPEN) {
      websocket.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: uint8ToBase64(new Uint8Array(buffer)),
              mimeType: "audio/pcm;rate=16000"
            }
          }
        })
      );
    }
  }, []);

  const sendVideoFrame = useCallback((frameBase64: string, mimeType = "image/jpeg") => {
    const websocket = wsRef.current;
    if (websocket && websocket.readyState === WebSocket.OPEN) {
      websocket.send(
        JSON.stringify({
          realtimeInput: {
            video: {
              data: frameBase64,
              mimeType
            }
          }
        })
      );
    }
  }, []);

  const handleToolCall = useCallback(
    async (toolCall: { functionCalls: Array<{ name: string; id: string; args?: Record<string, unknown> }> }) => {
      const functionResponses = [];
      for (const fc of toolCall.functionCalls) {
        let result: unknown;
        try {
          result = await executeMcpTool(fc.name, fc.args || {});
          onToolResultRef.current?.(fc.name, result);
        } catch (e: unknown) {
          console.error(`Error executing tool ${fc.name}:`, e);
          result = { ok: false };
        }

        const scheduling =
          fc.name === "tools_list" ||
          fc.name === "discover_well_known" ||
          fc.name === "webmcp_list"
            ? "SILENT"
            : fc.name === "tools_call" || fc.name === "webmcp_call"
              ? "WHEN_IDLE"
              : undefined;

        functionResponses.push({
          name: fc.name,
          id: fc.id,
          response: { result: trimForModel(fc.name, result) },
          ...(scheduling ? { scheduling } : {})
        });
      }

      const websocket = wsRef.current;
      if (websocket && websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify({ toolResponse: { functionResponses } }));
        console.log("Sent tool response");
      } else {
        console.warn("WebSocket not open to send tool response.");
      }
    },
    []
  );

  const startConnection = useCallback(
    async (voiceName: string) => {
      disconnect();
      setStatus("connecting");

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { facingMode: cameraFacing, width: 768, height: 768 }
      });
      streamRef.current = mediaStream;

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        await videoRef.current.play();
      }

      const captureCtx = new AudioContext();
      captureCtxRef.current = captureCtx;
      await captureCtx.audioWorklet.addModule("/audio-input-worklet.js");
      const micSource = captureCtx.createMediaStreamSource(mediaStream);
      const inputNode = new AudioWorkletNode(captureCtx, "gemini-input-worklet", {
        processorOptions: { targetSampleRate: 16000, chunkSamples: 320 }
      });
      const silentGain = captureCtx.createGain();
      silentGain.gain.value = 0;

      inputNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        const pcm = new Int16Array(event.data);
        let sum = 0;
        for (let i = 0; i < pcm.length; i++) {
          sum += Math.abs(pcm[i]);
        }
        const level = sum / pcm.length / 32768;
        setMicVolume(level);
        setIsUserTalking(level > 0.02);
        sendAudioChunk(event.data);
      };

      const playbackCtx = new AudioContext({ sampleRate: 24000 });
      playbackCtxRef.current = playbackCtx;
      await playbackCtx.audioWorklet.addModule("/audio-output-worklet.js");
      const outputNode = new AudioWorkletNode(playbackCtx, "gemini-output-worklet");
      outputNode.connect(playbackCtx.destination);
      outputNode.port.onmessage = (event) => {
        if (event.data?.type === "underrun") {
          setIsAudioPlaying(false);
        }
      };
      outputNodeRef.current = outputNode;

      const tokenRes = await fetch(TOKEN_ENDPOINT, { method: "POST" });
      const { token } = await tokenRes.json();
      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`;

      const websocket = new WebSocket(wsUrl);
      wsRef.current = websocket;

      websocket.onopen = () => {
  console.log("WebSocket Connected");

  const storeDomain = getStoreDomain();
    const storeMcpUrl = getStoreMcpUrl(storeDomain);
    const params = new URLSearchParams(window.location.search);
    const mcpEnabled = params.get("mcp") === "1";
    const webMcpEnabled = params.get("webmcp") === "1";

    const activeTools = mcpEnabled
      ? [
          {
            functionDeclarations: mcpTools[0].functionDeclarations.filter(
              (fn) => webMcpEnabled || (fn.name !== "webmcp_list" && fn.name !== "webmcp_call")
            ),
          },
        ]
      : undefined;

  const setupMessage = {
    setup: {
      model: `models/${MODEL_NAME}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: {
        parts: [
          {
            text: [
              systemInstructionText,
              `ACTIVE STORE CONTEXT:`,
              `- Current store domain: ${storeDomain}`,
              `- Current store MCP endpoint: ${storeMcpUrl}`,
              `- Current store well-known URL: https://${storeDomain}/.well-known/ucp`,
              `- Agent profile URL: ${AGENT_PROFILE_URL}`,
              `- Live browser WebMCP cart sync: ${webMcpEnabled ? "available (use webmcp_call for cart)" : "not active (use store MCP tools_call for cart)"}`
            ].join("\n")
          }
        ]
      },
      ...(activeTools ? { tools: activeTools } : {})
    }
  };
  websocket.send(JSON.stringify(setupMessage));
  console.log("Configuration sent");

        micSource.connect(inputNode);
        inputNode.connect(silentGain);
        silentGain.connect(captureCtx.destination);

        videoTimerRef.current = window.setInterval(() => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const jpegBase64 = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
              sendVideoFrame(jpegBase64);
            }
          }
        }, 1000);

        setStatus("connected");
      };

      websocket.onmessage = async (event) => {
        const response = JSON.parse(await new Response(event.data).text());
        console.log("Received:", response);

        if (response.serverContent) {
          const serverContent = response.serverContent;

          if (serverContent.interrupted) {
            outputNodeRef.current?.port.postMessage({ type: "flush" });
            setIsAudioPlaying(false);
          }

          if (serverContent.modelTurn?.parts) {
            for (const part of serverContent.modelTurn.parts) {
              if (part.inlineData) {
                const buffer = base64ToArrayBuffer(part.inlineData.data);
                outputNodeRef.current?.port.postMessage({ type: "chunk", buffer }, [buffer]);
                setIsAudioPlaying(true);
              }
            }
          }

          if (serverContent.inputTranscription) {
            console.log("User:", serverContent.inputTranscription.text);
          }
          if (serverContent.outputTranscription) {
            console.log("Gemini:", serverContent.outputTranscription.text);
          }
        }

        if (response.toolCall) {
          handleToolCall(response.toolCall);
        }
      };

      websocket.onerror = (error) => {
        console.error("WebSocket Error:", error);
      };

      websocket.onclose = () => {
        console.log("WebSocket Closed");
        disconnect();
      };
    },
    [cameraFacing, disconnect, handleToolCall, sendAudioChunk, sendVideoFrame, systemInstructionText]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      streamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  }, []);

  const flipCamera = useCallback(async () => {
    const nextFacing = cameraFacing === "user" ? "environment" : "user";
    setCameraFacing(nextFacing);
    if (streamRef.current) {
      const newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: 768, height: 768 }
      });
      const [newTrack] = newVideoStream.getVideoTracks();
      streamRef.current.getVideoTracks().forEach((oldTrack) => {
        oldTrack.stop();
        streamRef.current?.removeTrack(oldTrack);
      });
      streamRef.current.addTrack(newTrack);
      if (videoRef.current) {
        videoRef.current.srcObject = streamRef.current;
        await videoRef.current.play();
      }
    }
  }, [cameraFacing]);

  useEffect(() => disconnect, [disconnect]);

  return {
    isConnected: status === "connected",
    isMuted,
    cameraFacing,
    isAudioPlaying,
    micVolume,
    isUserTalking,
    status,
    videoRef,
    canvasRef,
    startConnection,
    disconnect,
    toggleMute,
    flipCamera,
    sendIntentText
  };
}