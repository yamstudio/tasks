namespace YamStudio.Theseus.WebApi;

internal static partial class HealthLog
{
    [LoggerMessage(Level = LogLevel.Warning, Message = "Health check failed: {Type}: {Reason}")]
    public static partial void Failed(ILogger logger, string type, string reason);
}
