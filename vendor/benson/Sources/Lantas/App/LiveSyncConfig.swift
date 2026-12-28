import Foundation

/// The model, provider and voice settings Lantas writes to
/// `~/.lantas/live/config.json`. Lantas Live reads the file again on every turn
/// so computer control always uses the same model, provider and key as the main
/// app, instead of a short list of Benson-era models.
///
/// Nothing is cached and no secret is stored here: the file lives inside the
/// user's home folder and is written by the Lantas desktop app, which already
/// holds the key in its own local settings.
/// One offline command from Lantas → Lantas Live settings. Matched locally so
/// common actions never spend model tokens.
struct LiveCommandSpec: Decodable, Equatable, Sendable {
    var id: String?
    var phrase: String
    var action: String
    var target: String
}

/// One provider/model pair synced from Lantas so Lantas Live and the notch
/// can switch models without editing the config by hand.
struct LiveModelRoute: Decodable, Equatable, Sendable {
    var provider: String?
    var providerName: String?
    var kind: String?
    var baseUrl: String?
    var apiKey: String?
    var model: String

    var trimmedModel: String { model.trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedBaseUrl: String { (baseUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedKey: String { (apiKey ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedProvider: String { (provider ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    var trimmedKind: String { (kind ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    var providerLabel: String {
        let name = (providerName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { return name }
        switch trimmedProvider.lowercased() {
        case "anthropic": return "Anthropic"
        case "openai": return "OpenAI"
        case "openrouter": return "OpenRouter"
        case "google": return "Google"
        case "groq": return "Groq"
        case "nvidia": return "NVIDIA NIM"
        case "ollama": return "Ollama"
        case "lmstudio": return "LM Studio"
        case "lantas": return "Lantas Local"
        case "xai": return "xAI"
        case "deepseek": return "DeepSeek"
        case "mistral": return "Mistral"
        case "together": return "Together AI"
        case "fireworks": return "Fireworks AI"
        case "cerebras": return "Cerebras"
        case "sambanova": return "SambaNova"
        case "perplexity": return "Perplexity"
        case "moonshot": return "Moonshot AI"
        case "github": return "GitHub Models"
        case "custom": return "Custom endpoint"
        case "": return "Custom endpoint"
        default: return trimmedProvider.prefix(1).uppercased() + trimmedProvider.dropFirst()
        }
    }
}

/// Keyboard shortcuts synced from Lantas Settings → Keybinds.
struct LiveSyncShortcuts: Decodable, Equatable, Sendable {
    var pushToTalk: String?
    var toggleListen: String?
    var openLive: String?
}

struct LiveSyncConfig: Decodable, Equatable, Sendable {
    var provider: String?
    var kind: String?
    var baseUrl: String?
    var apiKey: String?
    var model: String?
    var models: [String]?
    var routes: [LiveModelRoute]?
    var control: Bool?
    var voice: String?
    var speakReplies: Bool?
    var voiceRate: Double?
    var voicePitch: Double?
    var wakeWord: String?
    var voiceEngine: String?
    var kokoroVoice: String?
    var commands: [LiveCommandSpec]?
    /// Shortcuts from Lantas Settings → Keybinds (camelCase keys).
    var shortcuts: LiveSyncShortcuts?
    /// Smart hybrid routing from Lantas Safety settings.
    var hybridEnabled: Bool?
    var hybridLocalModel: String?
    var onboardingDone: Bool?
    var updatedAt: Double?

    private enum CodingKeys: String, CodingKey {
        case provider, kind, baseUrl, base_url, apiKey, api_key, model, models, routes, control, voice
        case speakReplies, speak_replies, voiceRate, voice_rate, voicePitch, voice_pitch
        case wakeWord, wake_word, voiceEngine, voice_engine, kokoroVoice, kokoro_voice
        case commands, shortcuts, onboardingDone, onboarding_done
        case hybridEnabled, hybrid_enabled, hybridLocalModel, hybrid_local_model
        case updatedAt, updated_at
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        provider = try c.decodeIfPresent(String.self, forKey: .provider)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        baseUrl = try c.decodeIfPresent(String.self, forKey: .baseUrl)
        if baseUrl == nil {
            baseUrl = try c.decodeIfPresent(String.self, forKey: .base_url)
        }
        apiKey = try c.decodeIfPresent(String.self, forKey: .apiKey)
        if apiKey == nil {
            apiKey = try c.decodeIfPresent(String.self, forKey: .api_key)
        }
        model = try c.decodeIfPresent(String.self, forKey: .model)
        models = try c.decodeIfPresent([String].self, forKey: .models)
        // A malformed route must not break the whole synced config.
        routes = try? c.decodeIfPresent([LiveModelRoute].self, forKey: .routes)
        control = try c.decodeIfPresent(Bool.self, forKey: .control)
        voice = try c.decodeIfPresent(String.self, forKey: .voice)
        speakReplies = try c.decodeIfPresent(Bool.self, forKey: .speakReplies)
        if speakReplies == nil {
            speakReplies = try c.decodeIfPresent(Bool.self, forKey: .speak_replies)
        }
        voiceRate = try c.decodeIfPresent(Double.self, forKey: .voiceRate)
        if voiceRate == nil {
            voiceRate = try c.decodeIfPresent(Double.self, forKey: .voice_rate)
        }
        voicePitch = try c.decodeIfPresent(Double.self, forKey: .voicePitch)
        if voicePitch == nil {
            voicePitch = try c.decodeIfPresent(Double.self, forKey: .voice_pitch)
        }
        wakeWord = try c.decodeIfPresent(String.self, forKey: .wakeWord)
        if wakeWord == nil {
            wakeWord = try c.decodeIfPresent(String.self, forKey: .wake_word)
        }
        voiceEngine = try c.decodeIfPresent(String.self, forKey: .voiceEngine)
        if voiceEngine == nil {
            voiceEngine = try c.decodeIfPresent(String.self, forKey: .voice_engine)
        }
        kokoroVoice = try c.decodeIfPresent(String.self, forKey: .kokoroVoice)
        if kokoroVoice == nil {
            kokoroVoice = try c.decodeIfPresent(String.self, forKey: .kokoro_voice)
        }
        // Decode commands leniently: one malformed row from a newer Lantas
        // must not make the whole synced config unreadable.
        if let list = try? c.decodeIfPresent([LiveCommandSpec].self, forKey: .commands) {
            commands = list
        } else {
            commands = nil
        }
        hybridEnabled = try c.decodeIfPresent(Bool.self, forKey: .hybridEnabled)
        if hybridEnabled == nil {
            hybridEnabled = try c.decodeIfPresent(Bool.self, forKey: .hybrid_enabled)
        }
        hybridLocalModel = try c.decodeIfPresent(String.self, forKey: .hybridLocalModel)
        if hybridLocalModel == nil {
            hybridLocalModel = try c.decodeIfPresent(String.self, forKey: .hybrid_local_model)
        }
        onboardingDone = try c.decodeIfPresent(Bool.self, forKey: .onboardingDone)
        if onboardingDone == nil {
            onboardingDone = try c.decodeIfPresent(Bool.self, forKey: .onboarding_done)
        }
        shortcuts = try? c.decodeIfPresent(LiveSyncShortcuts.self, forKey: .shortcuts)
        updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt)
        if updatedAt == nil {
            updatedAt = try c.decodeIfPresent(Double.self, forKey: .updated_at)
        }
    }

    /// `~/.lantas/live/config.json`, shared with the Lantas desktop app.
    static var fileURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("live")
            .appendingPathComponent("config.json")
    }

    /// The file decoded, even when no model key is set yet. Used for the wake
    /// word, local commands and voice selection, which work without a model.
    static func loadAny() -> LiveSyncConfig? {
        guard let data = try? Data(contentsOf: fileURL),
              let config = try? JSONDecoder().decode(LiveSyncConfig.self, from: data) else {
            return nil
        }
        return config
    }

    /// The file when it exists and names a usable model and key; nil otherwise
    /// so the helper falls back to its own saved provider.
    static func load() -> LiveSyncConfig? {
        guard let config = loadAny(), config.isUsable else { return nil }
        return config
    }

    /// The wake word from Lantas, lowercased, or "lantas" when unset.
    var trimmedWakeWord: String {
        let clean = (wakeWord ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return clean.isEmpty ? "lantas" : String(clean.prefix(32))
    }

    /// "kokoro" when Lantas asks the desktop app to speak (Kokoro, or the
    /// custom OpenAI-compatible voice picked in Voice settings), otherwise
    /// "system". "custom" uses the same speak-request bridge; the Lantas app
    /// decides which voice engine plays the sentence.
    var resolvedVoiceEngine: String {
        let engine = (voiceEngine ?? "system").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return engine == "kokoro" || engine == "custom" ? "kokoro" : "system"
    }

    var trimmedKokoroVoice: String {
        let clean = (kokoroVoice ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "af_heart" : clean
    }

    /// Valid local commands with a phrase, a known action and a target.
    var localCommands: [LiveCommandSpec] {
        (commands ?? []).filter { spec in
            let action = spec.action.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return !spec.phrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && !spec.target.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && ["open_app", "open_url", "shortcut"].contains(action)
        }
    }

    var trimmedModel: String {
        (model ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var hybridRoutingEnabled: Bool {
        hybridEnabled ?? false
    }

    var trimmedHybridLocalModel: String {
        let clean = (hybridLocalModel ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "llama3.2:3b" : clean
    }

    /// The synced route that matches the selected model, when Lantas included
    /// one. It carries the provider, kind, base URL, key and exact model so
    /// switching models in the notch or Lantas Live needs only the model name.
    private var activeRoute: LiveModelRoute? {
        guard let routes, !routes.isEmpty else { return nil }
        let wantedModel = trimmedModel.lowercased()
        guard !wantedModel.isEmpty else { return nil }
        let wantedProvider = (provider ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let exact = routes.first(where: {
            $0.trimmedModel.lowercased() == wantedModel
                && $0.trimmedProvider.lowercased() == wantedProvider
        }) {
            return exact
        }
        return routes.first(where: { $0.trimmedModel.lowercased() == wantedModel })
    }

    var trimmedKey: String {
        if let route = activeRoute { return route.trimmedKey }
        return (apiKey ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Anthropic keeps its own client. Google, Ollama and OpenCode speak the
    /// OpenAI-compatible protocol at their own base URL, like every other
    /// provider Lantas supports.
    var providerKind: String {
        let p = (activeRoute?.trimmedProvider ?? provider ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        let k = (activeRoute?.trimmedKind ?? kind ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        if p == "anthropic" || k == "anthropic" || p == "claude" { return "anthropic" }
        if p == "google" || k == "google" || k == "gemini" { return "google" }
        if p == "ollama" || k == "ollama" { return "ollama" }
        if p == "opencode" || p == "opencode_local" || k == "opencode" { return "opencode" }
        if p == "custom" || k == "custom" { return "custom" }
        return "openai"
    }

    /// The provider name as the user sees it in Lantas.
    var displayProviderName: String {
        if let route = activeRoute { return route.providerLabel }
        let raw = (provider ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        switch raw.lowercased() {
        case "anthropic": return "Anthropic"
        case "openai": return "OpenAI"
        case "openrouter": return "OpenRouter"
        case "google": return "Google"
        case "groq": return "Groq"
        case "nvidia": return "NVIDIA NIM"
        case "ollama": return "Ollama"
        case "lmstudio": return "LM Studio"
        case "lantas": return "Lantas Local"
        case "xai": return "xAI"
        case "deepseek": return "DeepSeek"
        case "mistral": return "Mistral"
        case "together": return "Together AI"
        case "fireworks": return "Fireworks AI"
        case "cerebras": return "Cerebras"
        case "sambanova": return "SambaNova"
        case "perplexity": return "Perplexity"
        case "moonshot": return "Moonshot AI"
        case "github": return "GitHub Models"
        case "opencode": return "OpenCode Zen"
        case "opencode_local": return "OpenCode on this Mac"
        case "custom": return "Custom endpoint"
        case "": return "Custom endpoint"
        default: return raw.prefix(1).uppercased() + raw.dropFirst()
        }
    }

    /// The OpenAI-compatible endpoint, key and model for every non-Anthropic
    /// provider. Local servers need no key. Nil when the file cannot be used.
    var openAICompatible: (baseURL: String, apiKey: String, model: String)? {
        let model = activeRoute?.trimmedModel ?? trimmedModel
        var base = activeRoute?.trimmedBaseUrl ?? (baseUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !model.isEmpty, !base.isEmpty else { return nil }
        while base.hasSuffix("/") {
            base.removeLast()
        }
        switch providerKind {
        case "ollama":
            if !base.lowercased().hasSuffix("/v1") { base += "/v1" }
        case "google":
            if !base.lowercased().hasSuffix("/openai") { base += "/openai" }
        default:
            break
        }
        guard CustomOpenAIClient.resolvedEndpointURL(from: base) != nil else { return nil }
        let key = trimmedKey
        let host = URL(string: base)?.host?.lowercased() ?? ""
        let isLocal = host == "localhost" || host == "127.0.0.1" || host == "::1"
        guard !key.isEmpty || isLocal else { return nil }
        return (base, key, model)
    }

    var isUsable: Bool {
        guard !trimmedModel.isEmpty else { return false }
        if providerKind == "anthropic" { return !trimmedKey.isEmpty }
        return openAICompatible != nil
    }
}
