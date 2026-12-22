import Foundation

/// Universal OpenAI-compatible Chat Completions client (`/chat/completions`):
/// - SSE streaming tool calls (`"stream": true`) with cached per-(host, model) capability negotiation
/// - Zero-cost TLS pre-warming + cached base64 images
/// - Works out-of-the-box with OpenRouter, Google Gemini OpenAI-compat, Groq, Cerebras, & local
///   Ollama / LM Studio / MLX / oMLX servers (a saved API key is attached over plain HTTP for
///   loopback-only endpoints, e.g. `omlx serve --api-key ...` on 127.0.0.1)
public final class CustomOpenAIClient: LantasLLMClient, @unchecked Sendable {
    public static let shared = CustomOpenAIClient()

    private struct EndpointCapabilities: Sendable, Equatable {
        var forceToolChoice: Bool = true
        var includeReasoningEffort: Bool = true
        var includeThinkingToggle: Bool = true
        var supportsStreaming: Bool = true
        /// Local endpoints: screenshots go only to models that accept images.
        var includeImages: Bool = true
        /// Local endpoints: the last fallback drops the tools array and lets
        /// the model answer in plain text instead of failing the request.
        var includeTools: Bool = true
    }

    private let session: URLSession = LLMNetworking.makeHardenedSession(requestTimeout: 35, resourceTimeout: 70)
    private let capLock = NSLock()
    private var capabilities: [String: EndpointCapabilities] = [:]

    private init() {}

    public func prewarmConnection(rawBaseURL: String?) {
        guard let url = Self.resolvedEndpointURL(from: rawBaseURL),
              url.scheme?.lowercased() == "https" else { return }
        LLMNetworking.prewarmStream(url: url)
    }

    public static func resolvedEndpointURL(from rawBaseURL: String?) -> URL? {
        let trimmed = (rawBaseURL ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty else { return nil }
        if trimmed.hasSuffix("/chat/completions") {
            return URL(string: trimmed)
        }
        return URL(string: "\(trimmed)/chat/completions")
    }

    public static func isLocalEndpoint(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased() else { return false }
        return host == "localhost" || host == "127.0.0.1" || host == "::1"
    }

    public static func validateEndpointSecurity(_ url: URL) throws {
        guard let scheme = url.scheme?.lowercased(),
              let host = url.host?.trimmingCharacters(in: .whitespacesAndNewlines),
              !host.isEmpty else {
            throw LLMClientError.invalidEndpoint(url.absoluteString)
        }
        if scheme == "https" { return }
        if scheme == "http" && isLocalEndpoint(url) { return }
        throw LLMClientError.invalidEndpoint("HTTPS is required for non-local Custom endpoints to protect your API key")
    }

    /// True when the saved API key should be attached as a `Bearer` header for this endpoint.
    /// Keys are always sent over HTTPS. They are also sent over plain HTTP to loopback endpoints
    /// (localhost / 127.0.0.1 / ::1), where traffic never leaves the machine, so keyed local servers
    /// such as `omlx serve --api-key ...` (default `http://127.0.0.1:8000/v1`) authenticate.
    /// Non-local HTTP endpoints are rejected outright by `validateEndpointSecurity`, so a key can
    /// never travel in plaintext across a network. The key check in Settings follows the same rule.
    public static func shouldAttachBearerKey(_ apiKey: String, scheme: String?, isLocal: Bool) -> Bool {
        guard !apiKey.isEmpty, let scheme = scheme?.lowercased() else { return false }
        return scheme == "https" || (isLocal && scheme == "http")
    }

    /// OpenAI-compatible `/models` URL for a base URL such as `http://127.0.0.1:8000/v1`
    /// (oMLX / LM Studio / Ollama `/v1` / mlx servers). Accepts a full `/chat/completions` URL too.
    public static func modelsURL(from rawBaseURL: String?) -> URL? {
        guard let trimmed = rawBaseURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else { return nil }
        let stripped = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let suffix = "/chat/completions"
        let base = stripped.hasSuffix(suffix) ? String(stripped.dropLast(suffix.count)) : stripped
        guard !base.isEmpty else { return nil }
        return URL(string: "\(base)/models")
    }

    public static let ollamaBaseURL = "http://localhost:11434/v1"

    /// Which server Settings' "Detect Models" should probe. A blank Base URL, or the untouched
    /// default (OpenRouter, which has its own tab and model picker), falls back to Ollama so one
    /// click still finds a local Ollama. `isFallback` means the user did not point Lantas at this
    /// server, so the saved key must not be sent to it.
    public static func modelDetectionTarget(configuredBaseURL: String?) -> (baseURL: String, isFallback: Bool) {
        let trimmed = (configuredBaseURL ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return (ollamaBaseURL, true) }
        if let host = URL(string: trimmed)?.host?.lowercased(),
           host == "openrouter.ai" || host.hasSuffix(".openrouter.ai") {
            return (ollamaBaseURL, true)
        }
        return (trimmed, false)
    }

    /// Guidance for a 401/403 from a local endpoint, where the usual cause is a server started with
    /// an API key (oMLX `--api-key`, LM Studio, llama.cpp) and no matching key saved in Lantas.
    /// Cloud endpoints get no hint: their own error body already says what is wrong, and their key
    /// may live on a different Settings tab.
    public static func authenticationFailureHint(status: Int, isLocal: Bool) -> String? {
        guard isLocal, status == 401 || status == 403 else { return nil }
        return "Authentication failed (HTTP \(status)). If this local server requires an API key (for example oMLX started with --api-key), save the matching key in Settings → Advanced → API Key."
    }

    /// Sanitized error body, plus the hint above for a 401/403 from a local endpoint.
    public static func describeHTTPFailure(status: Int, body: String, isLocal: Bool) -> String {
        guard let hint = authenticationFailureHint(status: status, isLocal: isLocal) else { return body }
        return body.isEmpty ? hint : "\(hint)\n\(body)"
    }

    /// Local GGUF models are usually text-only. Sending a screenshot to one
    /// makes llama-server reject the whole request (HTTP 500), so images go
    /// only to local models whose name says they accept vision input.
    public static func localModelSupportsVision(_ modelID: String) -> Bool {
        let id = modelID.lowercased()
        let markers = [
            "vision", "-vl", "vl-", "llava", "bakllava", "moondream", "minicpm-v",
            "pixtral", "internvl", "smolvlm", "idefics", "granite-vision",
            "gemma-3", "gemma3", "phi-3.5-vision", "phi-4-multimodal", "mistral-small-3.1",
            "kimi-vl", "llama-3.2-11b-vision", "llama-3.2-90b-vision",
            "qwen2-vl", "qwen2.5-vl", "qwen3-vl",
        ]
        return markers.contains { id.contains($0) }
    }

    /// Whether a model can read an image, local or hosted. Text-only models
    /// reject the whole request when a screenshot is attached, for example
    /// NVIDIA NIM's "Received multimodal data but multimodal processing is not
    /// enabled". Images go only to models whose name says they see.
    public static func modelSupportsVision(_ modelID: String) -> Bool {
        let id = modelID.lowercased()
        let textOnly = [
            "nemotron", "coder", "deepseek-r1", "deepseek-v3", "deepseek-r2",
            "math", "reason", "text-only", "textonly",
        ]
        if textOnly.contains(where: { id.contains($0) }) { return false }
        if localModelSupportsVision(id) { return true }
        let hosted = [
            "gpt-4o", "gpt-4.1", "gpt-4-turbo", "gpt-5", "claude-3", "claude-4",
            "claude-opus", "claude-sonnet", "claude-haiku", "gemini", "gemma-4", "gemma4",
            "grok-4", "grok-3-vision", "o3", "o4",
        ]
        return hosted.contains { id.contains($0) }
    }

    /// True when an endpoint error says the request carried an image the
    /// server cannot process, so the caller can retry without it.
    public static func errorMentionsImages(_ body: String) -> Bool {
        let low = body.lowercased()
        if low.contains("multimodal") { return true }
        let refusals = [
            "not enabled", "not supported", "unsupported", "cannot", "can't",
            "does not", "doesn't", "invalid", "only text", "text-only", "disabled",
        ]
        if low.contains("image") && refusals.contains(where: { low.contains($0) }) { return true }
        if low.contains("vision") && refusals.contains(where: { low.contains($0) }) { return true }
        return false
    }

    /// Options to try, in order, when a local endpoint rejects a request. The
    /// first retry drops the strict tool choice and thinking options, the next
    /// removes screenshots, and the last sends plain text with no tools.
    private static func relaxedLocalCapabilities(from caps: EndpointCapabilities) -> EndpointCapabilities? {
        var next = caps
        if next.forceToolChoice || next.includeReasoningEffort || next.includeThinkingToggle {
            next.forceToolChoice = false
            next.includeReasoningEffort = false
            next.includeThinkingToggle = false
            return next
        }
        if next.includeImages {
            next.includeImages = false
            return next
        }
        if next.includeTools {
            next.includeTools = false
            return next
        }
        return nil
    }

    /// A local server answers 400/422 for a request it cannot read and 500 for
    /// an internal failure such as an unsupported screenshot or a context that
    /// is too long. Both can be fixed by sending a smaller, simpler request.
    private static func shouldRetryLocal(status: Int) -> Bool {
        status == 400 || status == 422 || status == 500
    }

    /// Local chat templates sometimes echo the system prompt back as the
    /// assistant reply. Spoken aloud that reads like Lantas forgot who it is,
    /// so a reply that starts with the instructions is never an answer.
    private static func echoesSystemPrompt(_ text: String?, systemPrompt: String) -> Bool {
        let trimmed = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let low = trimmed.lowercased()
        if low.hasPrefix("you are lantas, a fast") || low.hasPrefix("you are lantas,") { return true }
        let head = String(low.prefix(240))
        if head.contains("always call `execute_batch`") || head.contains("always call execute_batch") { return true }
        let prompt = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if prompt.count >= 48, low.hasPrefix(String(prompt.prefix(48))) { return true }
        return false
    }

    private static let localEchoMessage = "Your local model repeated its instructions instead of answering. Try a larger local model or restart the server."

    /// The last local fallback: plain text, no tools and no strict tool choice.
    private static func plainLocalCapabilities(from caps: EndpointCapabilities) -> EndpointCapabilities {
        var next = caps
        next.forceToolChoice = false
        next.includeReasoningEffort = false
        next.includeThinkingToggle = false
        next.includeTools = false
        return next
    }

    private func capKey(url: URL, modelID: String) -> String {
        "\(url.host?.lowercased() ?? "")|\(modelID.lowercased())"
    }

    public func executePlan(_ payload: LLMRequestPayload) async throws -> LLMResponseResult {
        guard let endpointURL = Self.resolvedEndpointURL(from: payload.customBaseURL) else {
            throw LLMClientError.invalidEndpoint(payload.customBaseURL ?? "(empty)")
        }
        try Self.validateEndpointSecurity(endpointURL)
        let isLocal = Self.isLocalEndpoint(endpointURL)
        if !isLocal && payload.apiKey.isEmpty {
            throw LLMClientError.missingAPIKey
        }

        let clock = ContinuousClock()
        let start = clock.now
        let key = capKey(url: endpointURL, modelID: payload.modelID)
        let storedCaps = capLock.withLock { capabilities[key] ?? EndpointCapabilities() }
        var activeCaps = storedCaps
        if !Self.modelSupportsVision(payload.modelID) {
            activeCaps.includeImages = false
        }
        if isLocal {
            // Small local models often copy the system prompt when a tool call
            // is forced. Keep the tools but let the model choose to chat.
            activeCaps.forceToolChoice = false
        }

        func send(_ caps: EndpointCapabilities) async throws -> (data: Data, status: Int) {
            try await sendRequest(
                payload: payload,
                endpointURL: endpointURL,
                forceToolChoice: caps.forceToolChoice,
                includeReasoningEffort: caps.includeReasoningEffort,
                includeThinkingToggle: caps.includeThinkingToggle,
                isLocal: isLocal,
                includeImages: caps.includeImages,
                includeTools: caps.includeTools
            )
        }

        var (data, status) = try await send(activeCaps)
        var attempts = 0
        while !(200..<300).contains(status), attempts < 3 {
            let next: EndpointCapabilities
            if isLocal {
                guard Self.shouldRetryLocal(status: status),
                      let relaxed = Self.relaxedLocalCapabilities(from: activeCaps) else { break }
                next = relaxed
            } else {
                let errText = String(decoding: data, as: UTF8.self)
                if activeCaps.includeImages, Self.errorMentionsImages(errText) {
                    // The model was treated as vision-capable but refused the
                    // image. Drop it, remember that, and try again.
                    var dropped = activeCaps
                    dropped.includeImages = false
                    next = dropped
                } else {
                    guard status == 400 || status == 422,
                          activeCaps.forceToolChoice || activeCaps.includeReasoningEffort || activeCaps.includeThinkingToggle else { break }
                    next = EndpointCapabilities(
                        forceToolChoice: false,
                        includeReasoningEffort: false,
                        includeThinkingToggle: false,
                        supportsStreaming: true,
                        includeImages: activeCaps.includeImages,
                        includeTools: activeCaps.includeTools
                    )
                }
            }
            activeCaps = next
            attempts += 1
            (data, status) = try await send(activeCaps)
        }
        if activeCaps != storedCaps {
            capLock.withLock {
                var c = capabilities[key] ?? EndpointCapabilities()
                c.forceToolChoice = activeCaps.forceToolChoice
                c.includeReasoningEffort = activeCaps.includeReasoningEffort
                c.includeThinkingToggle = activeCaps.includeThinkingToggle
                c.includeImages = activeCaps.includeImages
                c.includeTools = activeCaps.includeTools
                capabilities[key] = c
            }
        }
        let finalData: Data
        if (200..<300).contains(status) {
            finalData = data
        } else {
            let errText = LLMNetworking.scrubErrorBody(String(decoding: data, as: UTF8.self), secretKey: payload.apiKey)
            throw LLMClientError.httpError(status, Self.describeHTTPFailure(status: status, body: errText, isLocal: isLocal))
        }

        var parsed = try parseChatCompletionsResponse(
            finalData,
            modelID: payload.modelID,
            isLocalEndpoint: isLocal,
            endpointURL: endpointURL
        )
        if isLocal, parsed.plan.actions.isEmpty,
           Self.echoesSystemPrompt(parsed.plan.say, systemPrompt: payload.systemPrompt) {
            let plain = Self.plainLocalCapabilities(from: activeCaps)
            let retry = try await send(plain)
            guard (200..<300).contains(retry.status) else {
                throw LLMClientError.invalidResponse(Self.localEchoMessage)
            }
            let second = try parseChatCompletionsResponse(
                retry.data,
                modelID: payload.modelID,
                isLocalEndpoint: isLocal,
                endpointURL: endpointURL
            )
            guard second.plan.actions.isEmpty == false
                || !Self.echoesSystemPrompt(second.plan.say, systemPrompt: payload.systemPrompt) else {
                throw LLMClientError.invalidResponse(Self.localEchoMessage)
            }
            parsed = second
        }
        let elapsed = start.duration(to: clock.now)
        let ms = Int(Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15)

        return LLMResponseResult(
            plan: parsed.plan,
            latencyMs: ms,
            modelUsed: payload.modelID,
            usage: parsed.usage
        )
    }

    public func executePlanStreaming(
        _ payload: LLMRequestPayload,
        onActionReady: @escaping @Sendable (ActionStep) -> Void
    ) async throws -> LLMResponseResult {
        try await executePlanStreaming(payload, onActionReady: onActionReady, onSayDelta: { _ in })
    }

    public func executePlanStreaming(
        _ payload: LLMRequestPayload,
        onActionReady: @escaping @Sendable (ActionStep) -> Void,
        onSayDelta: @escaping @Sendable (String) -> Void
    ) async throws -> LLMResponseResult {
        try await executePlanStreaming(payload, onActionReady: onActionReady, onSayDelta: onSayDelta, onIgnoreKnown: { _ in })
    }

    public func executePlanStreaming(
        _ payload: LLMRequestPayload,
        onActionReady: @escaping @Sendable (ActionStep) -> Void,
        onSayDelta: @escaping @Sendable (String) -> Void,
        onIgnoreKnown: @escaping @Sendable (Bool) -> Void
    ) async throws -> LLMResponseResult {
        guard let endpointURL = Self.resolvedEndpointURL(from: payload.customBaseURL) else {
            throw LLMClientError.invalidEndpoint(payload.customBaseURL ?? "(empty)")
        }
        try Self.validateEndpointSecurity(endpointURL)
        let isLocal = Self.isLocalEndpoint(endpointURL)
        if !isLocal && payload.apiKey.isEmpty {
            throw LLMClientError.missingAPIKey
        }

        let key = capKey(url: endpointURL, modelID: payload.modelID)
        let caps = capLock.withLock { capabilities[key] ?? EndpointCapabilities() }
        guard caps.supportsStreaming else {
            return try await executePlan(payload)
        }

        let clock = ContinuousClock()
        let start = clock.now

        func makeStreamingRequest(for c: EndpointCapabilities) throws -> URLRequest {
            try makeURLRequest(
                payload: payload,
                endpointURL: endpointURL,
                forceToolChoice: c.forceToolChoice,
                includeReasoningEffort: c.includeReasoningEffort,
                includeThinkingToggle: c.includeThinkingToggle,
                isLocal: isLocal,
                streaming: true,
                includeImages: c.includeImages,
                includeTools: c.includeTools
            )
        }

        let storedCaps = caps
        var activeCaps = storedCaps
        if !Self.modelSupportsVision(payload.modelID) {
            activeCaps.includeImages = false
        }
        if isLocal {
            activeCaps.forceToolChoice = false
        }
        let initialReq = try makeStreamingRequest(for: activeCaps)
        var (status, chunkStream) = try await LLMNetworking.streamData(for: initialReq)
        var attempts = 0
        while !(200..<300).contains(status), attempts < 3 {
            let errBytes = await LLMNetworking.collectErrorBody(from: chunkStream, maxBytes: 4096)
            let errText = String(decoding: errBytes, as: UTF8.self)
            let next: EndpointCapabilities
            if isLocal {
                guard Self.shouldRetryLocal(status: status),
                      let relaxed = Self.relaxedLocalCapabilities(from: activeCaps) else { break }
                next = relaxed
            } else {
                if activeCaps.includeImages, Self.errorMentionsImages(errText) {
                    // The model refused the image (for example NVIDIA NIM
                    // without multimodal): drop it and retry the same request.
                    var dropped = activeCaps
                    dropped.includeImages = false
                    next = dropped
                } else {
                    guard status == 400 || status == 422,
                          activeCaps.forceToolChoice || activeCaps.includeReasoningEffort || activeCaps.includeThinkingToggle else { break }
                    next = EndpointCapabilities(
                        forceToolChoice: false,
                        includeReasoningEffort: false,
                        includeThinkingToggle: false,
                        supportsStreaming: true,
                        includeImages: activeCaps.includeImages,
                        includeTools: activeCaps.includeTools
                    )
                }
            }
            activeCaps = next
            attempts += 1
            let retryReq = try makeStreamingRequest(for: activeCaps)
            (status, chunkStream) = try await LLMNetworking.streamData(for: retryReq)
        }
        if activeCaps != storedCaps {
            capLock.withLock {
                var c = capabilities[key] ?? EndpointCapabilities()
                c.forceToolChoice = activeCaps.forceToolChoice
                c.includeReasoningEffort = activeCaps.includeReasoningEffort
                c.includeThinkingToggle = activeCaps.includeThinkingToggle
                c.includeImages = activeCaps.includeImages
                c.includeTools = activeCaps.includeTools
                capabilities[key] = c
            }
        }
        if !isLocal && (status == 400 || status == 422) {
            _ = await LLMNetworking.collectErrorBody(from: chunkStream, maxBytes: 4096)
            // Stripped streaming request still rejected -> remember endpoint prefers non-streaming and retry once
            capLock.withLock {
                capabilities[key] = EndpointCapabilities(
                    forceToolChoice: false,
                    includeReasoningEffort: false,
                    includeThinkingToggle: false,
                    supportsStreaming: false,
                    includeImages: activeCaps.includeImages,
                    includeTools: activeCaps.includeTools
                )
            }
            return try await executePlan(payload)
        }
        guard (200..<300).contains(status) else {
            let errBytes = await LLMNetworking.collectErrorBody(from: chunkStream, maxBytes: 4096)
            let errText = LLMNetworking.scrubErrorBody(String(decoding: errBytes, as: UTF8.self), secretKey: payload.apiKey)
            throw LLMClientError.httpError(status, Self.describeHTTPFailure(status: status, body: errText, isLocal: isLocal))
        }

        var sseDecoder = SSELineDecoder()
        var scanner = StreamingActionScanner()
        var sayScanner = StreamingSayScanner()
        var ignoreScanner = StreamingIgnoreFlagScanner()
        var argBuffer = ""
        var textBuffer = ""
        var usage: LLMTokenUsage?

        func handleSSEPayload(_ data: Data) throws {
            guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return
            }

            if let streamErr = Self.parseStreamError(from: root, secretKey: payload.apiKey) {
                throw streamErr
            }

            if let u = Self.parseUsage(from: root, modelID: payload.modelID, isLocalEndpoint: isLocal, endpointURL: endpointURL) {
                usage = u
            }

            if let choices = root["choices"] as? [[String: Any]],
               let delta = choices.first?["delta"] as? [String: Any] {
                if let toolCalls = delta["tool_calls"] as? [[String: Any]] {
                    for tc in toolCalls {
                        let tcIdx = (tc["index"] as? NSNumber)?.intValue ?? 0
                        guard tcIdx == 0 else { continue }
                        if let fn = tc["function"] as? [String: Any],
                           let argChunk = fn["arguments"] as? String {
                            argBuffer += argChunk
                            if let ignoreFlag = ignoreScanner.feed(argChunk) {
                                onIgnoreKnown(ignoreFlag)
                            }
                            for step in scanner.feed(argChunk) {
                                onActionReady(step)
                            }
                            let sayDelta = sayScanner.feed(argChunk)
                            if !sayDelta.isEmpty {
                                onSayDelta(sayDelta)
                            }
                        }
                    }
                }
                if let contentChunk = delta["content"] as? String {
                    textBuffer += contentChunk
                }
            }
        }

        for try await chunk in chunkStream {
            if Task.isCancelled { throw CancellationError() }
            for data in sseDecoder.feedDataPayloads(chunk) {
                try handleSSEPayload(data)
            }
        }
        for data in sseDecoder.finishDataPayloads() {
            try handleSSEPayload(data)
        }

        let plan: ModelPlanResponse
        if !argBuffer.isEmpty {
            plan = try LantasPrompts.decodePlan(from: argBuffer)
        } else if !textBuffer.isEmpty {
            plan = (try? LantasPrompts.decodePlan(from: textBuffer)) ?? ModelPlanResponse(say: textBuffer, actions: [], done: true)
        } else {
            capLock.withLock {
                var c = capabilities[key] ?? EndpointCapabilities()
                c.supportsStreaming = false
                capabilities[key] = c
            }
            return try await executePlan(payload)
        }

        if isLocal, plan.actions.isEmpty,
           Self.echoesSystemPrompt(plan.say, systemPrompt: payload.systemPrompt) {
            let retry = try await executePlan(payload)
            if retry.plan.actions.isEmpty,
               Self.echoesSystemPrompt(retry.plan.say, systemPrompt: payload.systemPrompt) {
                throw LLMClientError.invalidResponse(Self.localEchoMessage)
            }
            return retry
        }

        let elapsed = start.duration(to: clock.now)
        let ms = Int(Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15)

        return LLMResponseResult(
            plan: plan,
            latencyMs: ms,
            modelUsed: payload.modelID,
            usage: usage
        )
    }

    static func parseStreamError(from root: [String: Any], secretKey: String) -> LLMClientError? {
        guard let errObj = root["error"] as? [String: Any] else { return nil }
        let rawMsg = (errObj["message"] as? String) ?? "Custom provider stream error"
        let cleanedMsg = LLMNetworking.scrubErrorBody(rawMsg, secretKey: secretKey)
        let rawType = (errObj["type"] as? String)?.lowercased() ?? ""
        let rawCodeStr = (errObj["code"] as? String)?.lowercased() ?? ""
        let rawCodeInt = (errObj["code"] as? NSNumber)?.intValue
        let lowMsg = cleanedMsg.lowercased()

        let errType: String
        if rawCodeInt == 401 || rawType == "authentication_error" || rawCodeStr == "invalid_api_key" {
            errType = "authentication_error"
        } else if rawCodeInt == 402 || rawType == "billing_error" || rawCodeStr == "insufficient_quota"
            || LLMRetryPolicy.bodySaysDoNotRetry(cleanedMsg) {
            errType = "billing_error"
        } else if rawCodeInt == 403 || rawType == "permission_error" {
            errType = "permission_error"
        } else if rawCodeInt == 429 || rawType == "rate_limit_error" || rawCodeStr.contains("rate_limit") {
            errType = "rate_limit_error"
        } else if rawCodeInt == 503 || rawCodeInt == 529 || rawType == "overloaded_error" || lowMsg.contains("overloaded") {
            errType = "overloaded_error"
        } else if rawCodeInt == 408 || rawCodeInt == 504 || rawType == "timeout_error" || rawCodeStr.contains("timeout") {
            errType = "timeout_error"
        } else if rawCodeInt == 400 || rawCodeInt == 422 || rawType == "invalid_request_error" {
            errType = "invalid_request_error"
        } else if let code = rawCodeInt, code >= 500 {
            errType = "api_error"
        } else if !rawType.isEmpty {
            errType = rawType
        } else if !rawCodeStr.isEmpty {
            errType = rawCodeStr
        } else {
            errType = "api_error"
        }
        return .serverStreamError(type: errType, message: cleanedMsg)
    }

    func makeURLRequest(
        payload: LLMRequestPayload,
        endpointURL: URL,
        forceToolChoice: Bool = true,
        includeReasoningEffort: Bool = true,
        includeThinkingToggle: Bool = true,
        isLocal: Bool = false,
        streaming: Bool = false,
        includeImages: Bool = true,
        includeTools: Bool = true
    ) throws -> URLRequest {
        var body = buildRequestBody(
            payload,
            forceToolChoice: forceToolChoice,
            includeReasoningEffort: includeReasoningEffort,
            includeThinkingToggle: includeThinkingToggle,
            isLocal: isLocal,
            includeImages: includeImages,
            includeTools: includeTools
        )
        if streaming {
            body["stream"] = true
        }
        var req = URLRequest(url: endpointURL)
        req.httpMethod = "POST"
        req.assumesHTTP3Capable = (endpointURL.scheme?.lowercased() == "https")
        if Self.shouldAttachBearerKey(payload.apiKey, scheme: endpointURL.scheme, isLocal: isLocal) {
            req.setValue("Bearer \(payload.apiKey)", forHTTPHeaderField: "Authorization")
        }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if streaming {
            req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        }
        req.setValue(OpenRouterCatalog.appTitle, forHTTPHeaderField: "X-Title")
        req.setValue(OpenRouterCatalog.appReferer, forHTTPHeaderField: "HTTP-Referer")
        req.httpBody = try LLMNetworking.serializeRequestBody(body)
        return req
    }

    private func sendRequest(
        payload: LLMRequestPayload,
        endpointURL: URL,
        forceToolChoice: Bool,
        includeReasoningEffort: Bool,
        includeThinkingToggle: Bool,
        isLocal: Bool,
        includeImages: Bool = true,
        includeTools: Bool = true
    ) async throws -> (data: Data, status: Int) {
        let req = try makeURLRequest(
            payload: payload,
            endpointURL: endpointURL,
            forceToolChoice: forceToolChoice,
            includeReasoningEffort: includeReasoningEffort,
            includeThinkingToggle: includeThinkingToggle,
            isLocal: isLocal,
            streaming: false,
            includeImages: includeImages,
            includeTools: includeTools
        )

        let (data, response) = try await session.data(for: req)
        LLMRetryContext.record(response: response)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        return (data, status)
    }

    public func buildRequestBody(
        _ payload: LLMRequestPayload,
        forceToolChoice: Bool = true,
        includeReasoningEffort: Bool = true,
        includeThinkingToggle: Bool = true,
        isLocal: Bool = false,
        includeImages: Bool = true,
        includeTools: Bool = true
    ) -> [String: Any] {
        var apiMessages: [[String: Any]] = [
            [
                "role": "system",
                "content": payload.systemPrompt
            ]
        ]

        for msg in payload.messages {
            if msg.role == .assistant {
                apiMessages.append([
                    "role": "assistant",
                    "content": msg.text
                ])
            } else if includeImages, let b64 = msg.resolvedImageBase64() {
                let parts: [[String: Any]] = [
                    ["type": "text", "text": msg.text.isEmpty ? " " : msg.text],
                    [
                        "type": "image_url",
                        "image_url": [
                            "url": "data:image/jpeg;base64,\(b64)"
                        ]
                    ]
                ]
                apiMessages.append([
                    "role": "user",
                    "content": parts
                ])
            } else {
                apiMessages.append([
                    "role": "user",
                    "content": msg.text.isEmpty ? " " : msg.text
                ])
            }
        }

        var body: [String: Any] = [
            "model": payload.modelID,
            "messages": apiMessages,
            "max_tokens": (payload.reasoningEffort == .high || payload.reasoningEffort == .max) ? 4096 : 2048
        ]
        if includeTools {
            let toolChoice: Any
            if forceToolChoice {
                let fnChoice: [String: Any] = ["type": "function", "function": ["name": "execute_batch"]]
                toolChoice = fnChoice
            } else {
                toolChoice = "auto"
            }
            body["tools"] = [
                [
                    "type": "function",
                    "function": [
                        "name": "execute_batch",
                        "description": "Execute batched macOS/web actions, draw on screen, and reply concisely when done.",
                        "parameters": LantasPrompts.executeBatchJSONSchema
                    ]
                ]
            ]
            body["tool_choice"] = toolChoice
        }
        if includeReasoningEffort, let effort = payload.reasoningEffort.customOpenAIValue(isLocal: isLocal) {
            body["reasoning_effort"] = effort
        }
        if includeThinkingToggle && payload.reasoningEffort == .lowest && ModelCoordinateSpace.supportsThinkingToggle(modelID: payload.modelID) {
            body["chat_template_kwargs"] = ["enable_thinking": false]
        }
        return body
    }

    public func parseChatCompletionsResponse(
        _ data: Data,
        modelID: String,
        isLocalEndpoint: Bool = false,
        endpointURL: URL? = nil
    ) throws -> (plan: ModelPlanResponse, usage: LLMTokenUsage?) {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = root["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any] else {
            throw LLMClientError.invalidResponse("Missing choices[0].message in Chat Completions response")
        }

        let usage = Self.parseUsage(from: root, modelID: modelID, isLocalEndpoint: isLocalEndpoint, endpointURL: endpointURL)

        if let toolCalls = message["tool_calls"] as? [[String: Any]] {
            for tc in toolCalls {
                if let fn = tc["function"] as? [String: Any] {
                    if let argStr = fn["arguments"] as? String {
                        return (try LantasPrompts.decodePlan(from: argStr), usage)
                    }
                    if let argDict = fn["arguments"] as? [String: Any] {
                        let d = try JSONSerialization.data(withJSONObject: argDict)
                        let plan = try LantasPrompts.decodePlan(from: d)
                        return (plan, usage)
                    }
                }
            }
        }

        if let content = message["content"] as? String, !content.isEmpty {
            if let decoded = try? LantasPrompts.decodePlan(from: content) {
                return (decoded, usage)
            }
            return (ModelPlanResponse(say: content, actions: [], done: true), usage)
        }

        throw LLMClientError.invalidResponse("No tool_calls or content found in Chat Completions response")
    }

    private static func parseUsage(
        from root: [String: Any],
        modelID: String,
        isLocalEndpoint: Bool,
        endpointURL: URL?
    ) -> LLMTokenUsage? {
        guard let u = root["usage"] as? [String: Any] else { return nil }
        let totalIn = (u["prompt_tokens"] as? NSNumber)?.intValue ?? 0
        let details = u["prompt_tokens_details"] as? [String: Any]
        let cachedRead = (details?["cached_tokens"] as? NSNumber)?.intValue ?? 0
        let uncachedIn = max(0, totalIn - cachedRead)
        let output = (u["completion_tokens"] as? NSNumber)?.intValue ?? 0
        let usd = LLMTokenUsage.openRouterCost(in: u, endpointURL: endpointURL) ?? LantasPrompts.estimateCostUSD(
            modelID: modelID,
            uncachedInput: uncachedIn,
            cachedRead: cachedRead,
            output: output,
            isLocalEndpoint: isLocalEndpoint
        )
        return LLMTokenUsage(
            inputTokens: uncachedIn,
            cachedReadTokens: cachedRead,
            outputTokens: output,
            estimatedUSD: usd
        )
    }
}
