import { useState } from "react";
import { Icon } from "../ui.jsx";
import { DEFAULT_SYNTHESIS_CHUNK_CHARACTERS, MAX_SPEECH_CHARACTERS } from "../../shared/speech.js";

const API_BASE_URL = "http://127.0.0.1:8787";

function curlGet(path) {
  return "curl '" + API_BASE_URL + path + "'";
}

function curlJson(method, path, payload) {
  return [
    "curl -X " + method + " " + API_BASE_URL + path + " \\",
    "  -H 'content-type: application/json' \\",
    "  -d '" + JSON.stringify(payload) + "'",
  ].join("\n");
}

function curlJsonWithId(method, path, idName, payload) {
  const variable = "$" + "{" + idName + "}";
  return [
    idName + "='replace-with-" + idName.toLowerCase().replaceAll("_", "-") + "'",
    "curl -X " + method + ' "' + API_BASE_URL + path + "/" + variable + '" \\',
    "  -H 'content-type: application/json' \\",
    "  -d '" + JSON.stringify(payload) + "'",
  ].join("\n");
}

const API_GUIDES = [
  {
    id: "system",
    label: "START HERE",
    title: "Check the local service",
    description: "Start with this read-only request. It reports the API and OmniVoice worker before you send a generation job.",
    examples: [
      {
        id: "health",
        method: "GET",
        path: "/api/health",
        title: "Read service health",
        description: "Returns the current state of Express and the local OmniVoice worker.",
        note: "Read-only. A provider can be idle until its first job.",
        curl: curlGet("/api/health"),
      },
    ],
  },
  {
    id: "voice-speech",
    label: "VOICE & SPEECH",
    title: "Find a voice and create WAV audio",
    description: "List available voices first, then pass a real voiceId into one of the speech generation routes. Both speech routes return JSON records with a local audioUrl.",
    examples: [
      {
        id: "voices-list",
        method: "GET",
        path: "/api/voices?q=anna&language=en",
        title: "Search voices",
        description: "Find presets and local voice clones. Remove q or language when you want the full library.",
        note: "The response contains the voiceId needed by the speech requests below.",
        curl: curlGet("/api/voices?q=anna&language=en"),
      },
      {
        id: "synthesize",
        method: "POST",
        path: "/api/synthesize",
        title: "Generate one WAV",
        description: `Create one speech file from text and a selected voice. Text is limited to ${MAX_SPEECH_CHARACTERS.toLocaleString("en-US")} characters and is automatically split into chunks of at most ${DEFAULT_SYNTHESIS_CHUNK_CHARACTERS.toLocaleString("en-US")} characters at safe boundaries.`,
        note: "Replace VOICE_ID with the id returned by /api/voices.",
        curl: curlJson("POST", "/api/synthesize", {
          text: "Xin chào từ VoiceNgon.",
          voiceId: "VOICE_ID",
          language: "vi",
          speed: 1,
          steps: 32,
          normalizeText: false,
        }),
      },
      {
        id: "synthesize-variants",
        method: "POST",
        path: "/api/synthesize/variants",
        title: "Generate 1, 2 or 4 variants",
        description: "Create 1, 2 or 4 WAV versions for one voice, or send ordered segments to combine multiple voices into each WAV.",
        note: `Set variantCount to 1, 2 or 4. Each segment needs text and voiceId; the combined script is limited to ${MAX_SPEECH_CHARACTERS.toLocaleString("en-US")} characters and long segments are split automatically with short natural pauses.`,
        curl: curlJson("POST", "/api/synthesize/variants", {
          text: "Đây là các phiên bản để bạn so sánh.",
          voiceId: "VOICE_ID",
          language: "vi",
          speed: 1,
          steps: 32,
          normalizeText: false,
          variantCount: 1,
        }),
      },
      {
        id: "voice-clone",
        method: "POST",
        path: "/api/voices/clone",
        title: "Save a local voice clone",
        description: "Create a searchable voice profile, then upload a short reference recording and its exact transcript. The avatar is generated automatically from the profile and the file stays in the local voice-assets directory.",
        note: "Use an audio file you have permission to use. All fields below are required, including the permission confirmation.",
        curl: [
          "curl -X POST " + API_BASE_URL + "/api/voices/clone \\",
          "  -F 'audio=@./reference.wav' \\",
          "  -F 'name=Lan · warm narrator' \\",
          "  -F 'language=Vietnamese' \\",
          "  -F 'languageCode=vi' \\",
          "  -F 'gender=female' \\",
          "  -F 'age=middle_aged' \\",
          "  -F 'accent=northern Vietnamese' \\",
          "  -F 'category=narration' \\",
          "  -F 'descriptor=Warm, clear narrator' \\",
          "  -F 'description=A calm, clear voice for Vietnamese documentary narration.' \\",
          "  -F 'refText=Đây là câu đọc tham chiếu.' \\",
          "  -F 'permissionConfirmed=true'",
        ].join("\n"),
      },
    ],
  },
  {
    id: "text-preparation",
    label: "TEXT PREPARATION",
    title: "Manage pronunciation rules",
    description: "Pronunciation rules are stored locally and applied while speech is synthesized.",
    examples: [
      {
        id: "pronunciations-list",
        method: "GET",
        path: "/api/pronunciations?language=vi",
        title: "List pronunciation rules",
        description: "Read the rules for one language. Omit language to read every stored rule.",
        curl: curlGet("/api/pronunciations?language=vi"),
      },
      {
        id: "pronunciations-create",
        method: "POST",
        path: "/api/pronunciations",
        title: "Add a pronunciation rule",
        description: "Save a term and the way OmniVoice should read it. New rules are enabled by default.",
        curl: curlJson("POST", "/api/pronunciations", {
          language: "vi",
          term: "AI",
          pronunciation: "ây-ai",
        }),
      },
      {
        id: "pronunciations-create-many",
        method: "POST",
        path: "/api/pronunciations/bulk",
        title: "Add multiple pronunciation rules",
        description: "Save several term-to-pronunciation mappings atomically. Every rule must include a term and pronunciation, and all rules must belong to the selected language and library.",
        curl: curlJson("POST", "/api/pronunciations/bulk", {
          language: "vi",
          libraryId: "PRONUNCIATION_LIBRARY_ID",
          rules: [
            { term: "AI", pronunciation: "ây-ai" },
            { term: "OpenAI", pronunciation: "ô-pen-ai" },
          ],
        }),
      },
      {
        id: "pronunciations-update",
        method: "PATCH",
        path: "/api/pronunciations/:id",
        title: "Update or disable a rule",
        description: "Change a rule's language, term or pronunciation, or toggle it without deleting it.",
        note: "Replace PRONUNCIATION_ID with the id returned by the list or create response.",
        curl: curlJsonWithId("PATCH", "/api/pronunciations", "PRONUNCIATION_ID", { enabled: false }),
      },
      {
        id: "pronunciations-delete",
        method: "DELETE",
        path: "/api/pronunciations/:id",
        title: "Delete a pronunciation rule",
        description: "Permanently remove one locally stored pronunciation rule.",
        note: "Replace PRONUNCIATION_ID before running this destructive request.",
        curl: curlJsonWithId("DELETE", "/api/pronunciations", "PRONUNCIATION_ID", {}),
      },
      {
        id: "pronunciations-delete-many",
        method: "DELETE",
        path: "/api/pronunciations",
        title: "Delete multiple pronunciation rules",
        description: "Remove several selected pronunciation rules in one request by sending their ids as a JSON array.",
        note: "Replace the example ids before running this destructive request.",
        curl: curlJson("DELETE", "/api/pronunciations", {
          ids: ["PRONUNCIATION_ID_1", "PRONUNCIATION_ID_2"],
        }),
      },
    ],
  },
  {
    id: "history-agent",
    label: "HISTORY & AGENT",
    title: "Read history or call the JSON-RPC Agent",
    description: "History lists generated assets and supports deleting one or multiple local records. The Agent uses one JSON-RPC endpoint with initialize, tools/list and tools/call methods.",
    tools: [
      "voices.list",
      "pronunciations.list",
      "speech.health",
      "speech.synthesize",
      "speech.synthesize_variants",
    ],
    examples: [
      {
        id: "history",
        method: "GET",
        path: "/api/history",
        title: "Read generated history",
        description: "Return the local list of voice-synthesis records.",
        curl: curlGet("/api/history"),
      },
      {
        id: "history-delete-one",
        method: "DELETE",
        path: "/api/history/:id",
        title: "Delete one history record",
        description: "Remove one selected record and its local audio output from generation history.",
        note: "Replace HISTORY_ID before running this destructive request. A shared output file is kept.",
        curl: curlJsonWithId("DELETE", "/api/history", "HISTORY_ID", {}),
      },
      {
        id: "history-delete-many",
        method: "DELETE",
        path: "/api/history",
        title: "Delete multiple history records",
        description: "Remove several selected records and their local audio outputs in one request by sending their ids as a JSON array.",
        note: "Replace the example ids before running this destructive request. Shared output files are kept.",
        curl: curlJson("DELETE", "/api/history", {
          ids: ["HISTORY_ID_1", "HISTORY_ID_2"],
        }),
      },
      {
        id: "agent-manifest",
        method: "GET",
        path: "/api/agent/manifest",
        title: "Read the Agent manifest",
        description: "Return the protocol version, RPC endpoint and complete tool schemas.",
        curl: curlGet("/api/agent/manifest"),
      },
      {
        id: "agent-initialize",
        method: "POST",
        path: "/api/agent/rpc",
        title: "Initialize a JSON-RPC session",
        description: "Confirm JSON-RPC 2.0 support and read the Agent server capabilities.",
        curl: curlJson("POST", "/api/agent/rpc", {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {},
        }),
      },
      {
        id: "agent-tools-list",
        method: "POST",
        path: "/api/agent/rpc",
        title: "List Agent tools",
        description: "Fetch the same tool definitions programmatically before calling one.",
        curl: curlJson("POST", "/api/agent/rpc", {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      },
      {
        id: "agent-tools-call",
        method: "POST",
        path: "/api/agent/rpc",
        title: "Call an Agent tool",
        description: "Use tools/call with a tool name and its arguments. The example reads the voice library without touching the REST route directly.",
        note: "Change params.name and params.arguments to call another tool listed above.",
        curl: curlJson("POST", "/api/agent/rpc", {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "voices.list",
            arguments: {},
          },
        }),
      },
    ],
  },
];

export function ApiView({ health }) {
  const [copiedId, setCopiedId] = useState("");

  const copyExample = async (id, command) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(""), 1600);
    } catch {
      setCopiedId("");
    }
  };

  return (
    <section className="api-view page-view" id="api-agent">
      <div className="page-heading-row api-page-heading">
        <div>
          <span className="eyebrow">DEVELOPER SURFACE</span>
          <h1>API & Agent</h1>
          <p>Copy a working request for every local REST endpoint and JSON-RPC operation.</p>
        </div>
        <span className={"api-state " + (health.engine?.ready ? "api-state-ready" : "")}>
          <span className="status-dot" />
          {health.engine?.ready ? "Engine ready" : "API ready · Engine idle"}
        </span>
      </div>

      <div className="api-guide-intro">
        <div className="api-guide-intro-copy">
          <span className="eyebrow">HOW TO USE THESE EXAMPLES</span>
          <h2>Choose a route, replace the example values, then run the command.</h2>
        <p>Every row pairs the method, path, purpose and a copy-ready curl command. Replace values such as VOICE_ID before you run it.</p>
        </div>
        <div className="api-base-url">
          <span>Base URL</span>
          <code>{API_BASE_URL}</code>
          <small>The UI runs on port 5173; the local API runs on port 8787.</small>
        </div>
      </div>

      <div className="api-guide-list">
        {API_GUIDES.map((section) => (
          <section aria-labelledby={"api-guide-" + section.id} className="api-guide-section" key={section.id}>
            <div className="api-guide-section-heading">
              <div>
                <span className="eyebrow">{section.label}</span>
                <h2 id={"api-guide-" + section.id}>{section.title}</h2>
              </div>
              <div>
                <p>{section.description}</p>
                {section.tools && (
                  <div className="api-tool-list">
                    <span>Tools:</span>
                    {section.tools.map((tool) => <code key={tool}>{tool}</code>)}
                  </div>
                )}
              </div>
            </div>
            <div className="api-example-list">
              {section.examples.map((example) => (
                <ApiExample copiedId={copiedId} example={example} key={example.id} onCopy={copyExample} />
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="api-security-note"><Icon name="info" size={15} /><span>The server binds to loopback by default. Add authentication and review the network boundary before exposing it beyond this machine.</span></p>
    </section>
  );
}

function ApiExample({ copiedId, example, onCopy }) {
  const copied = copiedId === example.id;
  return (
    <article className="api-example">
      <div className="api-example-info">
        <div className="api-example-route">
          <span className={"api-example-method http-method http-" + example.method.toLowerCase()}>{example.method}</span>
          <code>{example.path}</code>
        </div>
        <h3>{example.title}</h3>
        <p>{example.description}</p>
        {example.note && <p className="api-example-note"><Icon name="info" size={14} />{example.note}</p>}
      </div>
      <div className="api-example-code">
        <div className="api-example-code-heading">
          <span><span className="api-code-mark">curl</span> Example</span>
          <button aria-label={(copied ? "Copied curl for " : "Copy curl for ") + example.title} className="api-copy-button" onClick={() => onCopy(example.id, example.curl)} type="button">
            <Icon name={copied ? "check" : "copy"} size={14} />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
        <pre><code>{example.curl}</code></pre>
      </div>
    </article>
  );
}
