import Foundation

/// Instant answers for clock, date and day questions. These run before the
/// model fast path and cost zero tokens, so "what time is it" answers at once
/// instead of waiting on a network round trip.
enum LiveInstantAnswer {
    private static let cityZones: [(pattern: String, zone: String, label: String)] = [
        ("london|uk|britain|england", "Europe/London", "London"),
        ("paris|france", "Europe/Paris", "Paris"),
        ("berlin|germany|munich|frankfurt", "Europe/Berlin", "Berlin"),
        ("madrid|spain", "Europe/Madrid", "Madrid"),
        ("rome|milan|italy", "Europe/Rome", "Rome"),
        ("amsterdam|netherlands", "Europe/Amsterdam", "Amsterdam"),
        ("moscow|russia", "Europe/Moscow", "Moscow"),
        ("istanbul|turkey", "Europe/Istanbul", "Istanbul"),
        ("dubai|uae|emirates", "Asia/Dubai", "Dubai"),
        ("mumbai|delhi|india|bangalore|bengaluru", "Asia/Kolkata", "India"),
        ("singapore", "Asia/Singapore", "Singapore"),
        ("hong kong", "Asia/Hong_Kong", "Hong Kong"),
        ("beijing|shanghai|china", "Asia/Shanghai", "China"),
        ("tokyo|japan|osaka", "Asia/Tokyo", "Tokyo"),
        ("seoul|korea", "Asia/Seoul", "Seoul"),
        ("sydney|melbourne|australia", "Australia/Sydney", "Sydney"),
        ("new york|nyc|boston|miami|toronto|montreal", "America/New_York", "New York"),
        ("chicago|dallas|houston", "America/Chicago", "Chicago"),
        ("denver", "America/Denver", "Denver"),
        ("los angeles|la|san francisco|seattle|vancouver|portland", "America/Los_Angeles", "Los Angeles"),
        ("mexico city|mexico", "America/Mexico_City", "Mexico City"),
        ("sao paulo|são paulo|brazil", "America/Sao_Paulo", "São Paulo"),
        ("buenos aires|argentina", "America/Argentina/Buenos_Aires", "Buenos Aires"),
        ("lagos|nigeria", "Africa/Lagos", "Lagos"),
        ("cairo|egypt", "Africa/Cairo", "Cairo"),
        ("johannesburg|south africa", "Africa/Johannesburg", "Johannesburg")
    ]

    private static func clean(_ raw: String) -> String {
        var text = raw.lowercased()
            .replacingOccurrences(of: "’", with: "'")
        if let wake = try? NSRegularExpression(pattern: "^(hey|hi|ok|okay)\\s+(lantas|buffy)[,\\s]+", options: [.caseInsensitive]) {
            let range = NSRange(text.startIndex..., in: text)
            text = wake.stringByReplacingMatches(in: text, range: range, withTemplate: "")
        }
        if let polite = try? NSRegularExpression(pattern: "\\s*(please|thanks|thank you)$", options: [.caseInsensitive]) {
            let range = NSRange(text.startIndex..., in: text)
            text = polite.stringByReplacingMatches(in: text, range: range, withTemplate: "")
        }
        text = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        text = text.trimmingCharacters(in: CharacterSet(charactersIn: " .!?"))
        return text
    }

    private static func matches(_ pattern: String, _ text: String) -> Bool {
        text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private static func formatted(_ date: Date, format: String, zone: String?) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = format
        if let zone, let tz = TimeZone(identifier: zone) {
            formatter.timeZone = tz
        }
        return formatter.string(from: date)
    }

    /// Returns a short answer for a clock/date question, or nil for anything else.
    static func match(_ raw: String, now: Date = Date()) -> String? {
        let text = clean(raw)
        guard !text.isEmpty, text.count <= 90 else { return nil }

        var zone: String?
        var placeLabel = ""
        var main = text

        if let regex = try? NSRegularExpression(pattern: "\\b(?:in|for)\\s+([a-z .'-]+)$", options: [.caseInsensitive]) {
            let range = NSRange(text.startIndex..., in: text)
            if let result = regex.firstMatch(in: text, range: range),
               let placeRange = Range(result.range(at: 1), in: text) {
                let place = text[placeRange].trimmingCharacters(in: .whitespaces)
                var found = false
                for entry in cityZones where place.range(of: entry.pattern, options: [.regularExpression, .caseInsensitive]) != nil {
                    zone = entry.zone
                    placeLabel = entry.label
                    found = true
                    break
                }
                if found {
                    if let fullRange = Range(result.range(at: 0), in: text) {
                        main = String(text[..<fullRange.lowerBound]).trimmingCharacters(in: .whitespaces)
                    }
                } else if matches("\\b(time|date|day)\\b", text), matches("^(what|tell|current|today)", text) {
                    return nil
                }
            }
        }

        let asksNow = matches("^(what time is it|what'?s the time|what is the time|what'?s the date|what is the date|what day is it|what day is today|what'?s today'?s date|today'?s date|what time and date is it|what'?s the time and date)$", main)
        let asksTime = matches("\\b(what'?s?|what is|tell me|give me|current|check)?\\s*(the\\s+)?(time|clock)\\b", main)
            && matches("\\b(what|tell|current|time now|time is it|time please|got the time)\\b", main)
        let asksDate = matches("\\b(date|today'?s date|what day is (it|today)|what is today|what'?s today)\\b", main)
        let asksDay = matches("\\bwhat day (is it|is today|are we on)\\b", main)
        guard asksTime || asksDate || asksDay || asksNow else { return nil }
        if matches("\\b(what time|when|how long|how many|how much|why|who|where)\\b", main), !asksNow {
            let exact = matches("\\b(what time is it|what'?s the time|what is the time|what'?s the date|what is the date|what day is it|what day is today|today'?s date)\\b", main)
            if !exact { return nil }
        }

        let whereText = zone == nil ? "" : " in \(placeLabel)"
        if (asksTime || asksNow), (asksDate || asksDay), matches("date|day", main) {
            let clock = formatted(now, format: "h:mm a", zone: zone)
            let day = formatted(now, format: "EEEE, MMMM d, yyyy", zone: zone)
            return "It is \(clock)\(whereText) on \(day)."
        }
        if asksDate || asksDay {
            let day = formatted(now, format: "EEEE, MMMM d, yyyy", zone: zone)
            if zone != nil { return "In \(placeLabel) it is \(day)." }
            return "Today is \(day)."
        }
        if asksTime {
            return "It is \(formatted(now, format: "h:mm a", zone: zone))\(whereText)."
        }
        return nil
    }
}
