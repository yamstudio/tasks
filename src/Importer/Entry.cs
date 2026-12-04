namespace Tasks.Importer;

internal static class Entry
{
    private static Task<int> Main(string[] args) => Cli.RunAsync(args);
}
