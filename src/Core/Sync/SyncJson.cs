using System.Collections.Immutable;
using System.Globalization;
using System.Text;
using System.Text.Json;

namespace YamStudio.Theseus.Core.Sync;

/// <summary>
/// The JSON wire format for operations, entity state and apply results: what crosses the WebAssembly boundary
/// and what the sync endpoint will carry. Reflection-free (JsonDocument and Utf8JsonWriter only) and canonical:
/// one value has one spelling, so the same input gives the same string on the server, in the browser and in tests.
/// A field value is <c>{"t":"text|flag|date|instant|id|null","v":...}</c>.
/// </summary>
public static class SyncJson
{
    private const string InstantFormat = "yyyy-MM-ddTHH:mm:ss.fffffffZ";
    private const string DateFormat = "yyyy-MM-dd";

    public static string WriteOp(Op op)
    {
        ArgumentNullException.ThrowIfNull(op);
        return Build(w =>
        {
            w.WriteStartObject();
            w.WriteString("opId", op.OpId.ToString("D"));
            w.WriteString("deviceId", op.DeviceId.ToString("D"));
            w.WriteString("clock", op.Clock.ToString());
            w.WriteNumber("baseSeq", op.BaseSeq);
            w.WriteString("kind", op.Kind.ToString());
            w.WriteString("entity", op.Entity.ToString());
            w.WriteString("entityId", op.EntityId.ToString("D"));
            if (op.Field is { } field)
            {
                w.WriteString("field", field.ToString());
            }

            if (op.Value is not null)
            {
                w.WritePropertyName("value");
                WriteValue(w, op.Value);
            }

            if (op.Values is not null)
            {
                w.WriteStartObject("values");
                foreach (var (key, value) in op.Values.OrderBy(v => v.Key))
                {
                    w.WritePropertyName(key.ToString());
                    WriteValue(w, value);
                }

                w.WriteEndObject();
            }

            w.WriteEndObject();
        });
    }

    public static bool TryReadOp(string json, out Op? op, out string error)
    {
        ArgumentNullException.ThrowIfNull(json);
        op = null;
        try
        {
            using var document = JsonDocument.Parse(json);
            var e = document.RootElement;
            Require(e.ValueKind == JsonValueKind.Object, "An operation must be a JSON object.");
            var kind = ReadEnum<OpKind>(e, "kind");
            var entity = ReadEnum<EntityKind>(e, "entity");
            Field? field = e.TryGetProperty("field", out _) ? ReadEnum<Field>(e, "field") : null;
            FieldValue? value = e.TryGetProperty("value", out var v) ? ReadValue(v) : null;
            ImmutableDictionary<Field, FieldValue>? values = null;
            if (e.TryGetProperty("values", out var vs))
            {
                Require(vs.ValueKind == JsonValueKind.Object, "values must be an object.");
                var builder = ImmutableDictionary.CreateBuilder<Field, FieldValue>();
                foreach (var p in vs.EnumerateObject())
                {
                    builder[ParseEnum<Field>(p.Name)] = ReadValue(p.Value);
                }

                values = builder.ToImmutable();
            }

            op = new Op(
                ReadGuid(e, "opId"),
                ReadGuid(e, "deviceId"),
                ReadClock(e, "clock"),
                ReadLong(e, "baseSeq"),
                kind,
                entity,
                ReadGuid(e, "entityId"),
                field,
                value,
                values);
            error = string.Empty;
            return true;
        }
        catch (Exception ex) when (ex is WireException or JsonException)
        {
            error = ex.Message;
            return false;
        }
    }

    public static string WriteState(EntityState state)
    {
        ArgumentNullException.ThrowIfNull(state);
        return Build(w => WriteStateBody(w, state));
    }

    public static bool TryReadState(string json, out EntityState? state, out string error)
    {
        ArgumentNullException.ThrowIfNull(json);
        state = null;
        try
        {
            using var document = JsonDocument.Parse(json);
            state = ReadStateBody(document.RootElement);
            error = string.Empty;
            return true;
        }
        catch (Exception ex) when (ex is WireException or JsonException)
        {
            error = ex.Message;
            return false;
        }
    }

    public static string WriteResult(ApplyResult result)
    {
        ArgumentNullException.ThrowIfNull(result);
        return Build(w =>
        {
            w.WriteStartObject();
            w.WriteString("status", result.Status.ToString());
            w.WriteString("reason", result.Reason.ToString());
            w.WriteString("detail", result.Detail);
            w.WriteStartArray("changedFields");
            foreach (var field in result.ChangedFields.Order())
            {
                w.WriteStringValue(field.ToString());
            }

            w.WriteEndArray();
            w.WritePropertyName("state");
            if (result.State is null)
            {
                w.WriteNullValue();
            }
            else
            {
                WriteStateBody(w, result.State);
            }

            w.WriteEndObject();
        });
    }

    private static void WriteStateBody(Utf8JsonWriter w, EntityState state)
    {
        w.WriteStartObject();
        w.WriteString("kind", state.Kind.ToString());
        w.WriteString("id", state.Id.ToString("D"));
        w.WriteBoolean("deleted", state.IsDeleted);
        w.WriteString("createdAt", state.CreatedAt.ToString(InstantFormat, CultureInfo.InvariantCulture));
        w.WriteString("updatedAt", state.UpdatedAt.ToString(InstantFormat, CultureInfo.InvariantCulture));
        w.WriteStartObject("fields");
        foreach (var field in FieldRules.FieldsOf(state.Kind).Order())
        {
            w.WritePropertyName(field.ToString());
            WriteValue(w, state.Get(field));
        }

        w.WriteEndObject();
        w.WritePropertyName("clocks");
        w.WriteRawValue(ClocksJson.Write(state));
        w.WriteEndObject();
    }

    private static EntityState ReadStateBody(JsonElement e)
    {
        Require(e.ValueKind == JsonValueKind.Object, "State must be a JSON object.");
        var kind = ReadEnum<EntityKind>(e, "kind");
        var fieldsElement = Property(e, "fields");
        Require(fieldsElement.ValueKind == JsonValueKind.Object, "fields must be an object.");
        var fields = ImmutableDictionary.CreateBuilder<Field, FieldValue>();
        foreach (var p in fieldsElement.EnumerateObject())
        {
            var field = ParseEnum<Field>(p.Name);
            Require(FieldRules.Has(kind, field), $"{kind} has no field {field}.");
            var value = ReadValue(p.Value);
            Require(
                FieldRules.TryNormalize(field, value, out var normalized, out var problem) && normalized.Equals(value),
                $"{field}: {(problem.Length > 0 ? problem : "value is not in normal form.")}");
            fields[field] = value;
        }

        // A state stored before a field existed (an app that synced with an older server, a row an older server wrote)
        // has no such field: it reads as the field's default. Only a field the entity cannot exist without is required.
        foreach (var field in FieldRules.FieldsOf(kind))
        {
            if (fields.ContainsKey(field))
            {
                continue;
            }

            Require(!FieldRules.RequiredOn(kind).Contains(field), $"fields is missing {field}.");
            fields[field] = FieldRules.DefaultOf(field);
        }

        Require(ClocksJson.TryRead(Property(e, "clocks").GetRawText(), out var clocks, out var life), "clocks is malformed.");
        return new EntityState(
            kind,
            ReadGuid(e, "id"),
            fields.ToImmutable(),
            clocks,
            ReadInstant(e, "createdAt"),
            ReadInstant(e, "updatedAt"),
            life,
            ReadBool(e, "deleted"));
    }

    private static void WriteValue(Utf8JsonWriter w, FieldValue value)
    {
        w.WriteStartObject();
        switch (value)
        {
            case TextValue t:
                w.WriteString("t", "text");
                w.WriteString("v", t.Value);
                break;
            case FlagValue f:
                w.WriteString("t", "flag");
                w.WriteBoolean("v", f.Value);
                break;
            case DateValue d:
                w.WriteString("t", "date");
                w.WriteString("v", d.Value.ToString(DateFormat, CultureInfo.InvariantCulture));
                break;
            case InstantValue i:
                w.WriteString("t", "instant");
                w.WriteString("v", i.Value.ToUniversalTime().ToString(InstantFormat, CultureInfo.InvariantCulture));
                break;
            case IdValue g:
                w.WriteString("t", "id");
                w.WriteString("v", g.Value.ToString("D"));
                break;
            default:
                w.WriteString("t", "null");
                break;
        }

        w.WriteEndObject();
    }

    private static FieldValue ReadValue(JsonElement e)
    {
        Require(e.ValueKind == JsonValueKind.Object, "A value must be an object with t and v.");
        var type = ReadString(e, "t");
        if (type == "null")
        {
            return FieldValue.Null;
        }

        var v = Property(e, "v");
        switch (type)
        {
            case "text":
                Require(v.ValueKind == JsonValueKind.String, "A text value must be a string.");
                return FieldValue.Of(v.GetString()!);
            case "flag":
                Require(v.ValueKind is JsonValueKind.True or JsonValueKind.False, "A flag value must be true or false.");
                return FieldValue.Of(v.GetBoolean());
            case "date":
                Require(
                    v.ValueKind == JsonValueKind.String
                    && DateOnly.TryParseExact(v.GetString(), DateFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date),
                    "A date value must be yyyy-MM-dd.");
                return FieldValue.Of(DateOnly.ParseExact(v.GetString()!, DateFormat, CultureInfo.InvariantCulture));
            case "instant":
                return FieldValue.Of(ParseInstant(v));
            case "id":
                Require(v.ValueKind == JsonValueKind.String && Guid.TryParseExact(v.GetString(), "D", out _), "An id value must be a guid.");
                return FieldValue.Of(Guid.ParseExact(v.GetString()!, "D"));
            default:
                throw new WireException($"Unknown value type '{type}'.");
        }
    }

    private static DateTime ParseInstant(JsonElement v)
    {
        Require(
            v.ValueKind == JsonValueKind.String
            && DateTime.TryParseExact(v.GetString(), InstantFormat, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out _),
            "An instant must be yyyy-MM-ddTHH:mm:ss.fffffffZ.");
        return DateTime.SpecifyKind(
            DateTime.ParseExact(v.GetString()!, InstantFormat, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal),
            DateTimeKind.Utc);
    }

    private static string Build(Action<Utf8JsonWriter> write)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            write(writer);
        }

        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private static JsonElement Property(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var p) ? p : throw new WireException($"Missing property '{name}'.");

    private static string ReadString(JsonElement e, string name)
    {
        var p = Property(e, name);
        Require(p.ValueKind == JsonValueKind.String, $"'{name}' must be a string.");
        return p.GetString()!;
    }

    private static Guid ReadGuid(JsonElement e, string name)
    {
        Require(Guid.TryParseExact(ReadString(e, name), "D", out var g), $"'{name}' must be a guid.");
        return g;
    }

    private static long ReadLong(JsonElement e, string name)
    {
        var p = Property(e, name);
        Require(p.ValueKind == JsonValueKind.Number && p.TryGetInt64(out _), $"'{name}' must be an integer.");
        return p.GetInt64();
    }

    private static bool ReadBool(JsonElement e, string name)
    {
        var p = Property(e, name);
        Require(p.ValueKind is JsonValueKind.True or JsonValueKind.False, $"'{name}' must be true or false.");
        return p.GetBoolean();
    }

    private static Hlc ReadClock(JsonElement e, string name)
    {
        Require(Hlc.TryParse(ReadString(e, name), out var clock), $"'{name}' is not a clock.");
        return clock;
    }

    private static DateTime ReadInstant(JsonElement e, string name) => ParseInstant(Property(e, name));

    private static T ReadEnum<T>(JsonElement e, string name)
        where T : struct, Enum => ParseEnum<T>(ReadString(e, name));

    private static T ParseEnum<T>(string text)
        where T : struct, Enum
    {
        Require(
            text.Length > 0 && char.IsLetter(text[0]) && Enum.TryParse<T>(text, out var value) && Enum.IsDefined(value),
            $"'{text}' is not a valid {typeof(T).Name}.");
        return Enum.Parse<T>(text);
    }

    private static void Require(bool condition, string message)
    {
        if (!condition)
        {
            throw new WireException(message);
        }
    }

    private sealed class WireException(string message) : Exception(message);
}
