using Microsoft.Extensions.Configuration;

namespace YamStudio.Theseus.Migrate;

internal static class Entry
{
    private static Task<int> Main() =>
        Migrator.RunAsync(new ConfigurationBuilder().AddEnvironmentVariables().Build(), Console.Out, Console.Error, CancellationToken.None);
}
