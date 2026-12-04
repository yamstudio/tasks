using System.Collections.Immutable;
using System.Text.Json;

namespace YamStudio.Theseus.Core.Sync;

/// <summary>
/// The <c>Clocks</c> column: a JSON object of field name to clock string, plus <c>_life</c> for the entity's
/// life register. A never-written field has no entry, so an imported row's <c>{}</c> means "everything is older
/// than any real operation".
/// </summary>
public static class ClocksJson
{
    private const string LifeKey = "_life";

    public static string Write(EntityState state)
    {
        ArgumentNullException.ThrowIfNull(state);
        var entries = state.Clocks
            .Where(c => c.Value != Hlc.Zero)
            .Select(c => (Key: c.Key.ToString(), Clock: c.Value))
            .ToList();
        if (state.LifeClock != Hlc.Zero)
        {
            entries.Add((LifeKey, state.LifeClock));
        }

        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            foreach (var (key, clock) in entries.OrderBy(e => e.Key, StringComparer.Ordinal))
            {
                writer.WriteString(key, clock.ToString());
            }

            writer.WriteEndObject();
        }

        return System.Text.Encoding.UTF8.GetString(stream.ToArray());
    }

    public static bool TryRead(string json, out ImmutableDictionary<Field, Hlc> clocks, out Hlc life)
    {
        clocks = ImmutableDictionary<Field, Hlc>.Empty;
        life = Hlc.Zero;
        ArgumentNullException.ThrowIfNull(json);
        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(json);
        }
        catch (JsonException)
        {
            return false;
        }

        using (document)
        {
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            var builder = ImmutableDictionary.CreateBuilder<Field, Hlc>();
            foreach (var property in document.RootElement.EnumerateObject())
            {
                if (property.Value.ValueKind != JsonValueKind.String || !Hlc.TryParse(property.Value.GetString(), out var clock))
                {
                    return false;
                }

                if (property.Name == LifeKey)
                {
                    life = clock;
                }
                else if (Enum.TryParse<Field>(property.Name, out var field) && Enum.IsDefined(field))
                {
                    builder[field] = clock;
                }
                else
                {
                    return false;
                }
            }

            clocks = builder.ToImmutable();
            return true;
        }
    }
}
