using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace YamStudio.Theseus.WebApi.Data;

/// <summary>
/// The database. Every write that touches a <see cref="SyncEntity"/> gets a fresh <c>Seq</c> from the
/// one-row <see cref="Meta"/> counter, taken inside the same transaction as the rows. The counter row's
/// lock is held until commit, so writers are serialized and <c>Seq</c> order equals commit order: a
/// client that has seen Seq N has seen every row with a lower Seq (docs/sync.md). All writes go through
/// <see cref="SaveChangesAsync(CancellationToken)"/>; raw SQL or ExecuteUpdate would bypass the stamping.
/// </summary>
public sealed class TasksDbContext(DbContextOptions<TasksDbContext> options) : DbContext(options)
{
    public DbSet<Folder> Folders => Set<Folder>();

    public DbSet<TaskList> Lists => Set<TaskList>();

    public DbSet<TaskItem> Tasks => Set<TaskItem>();

    public DbSet<TaskStep> Steps => Set<TaskStep>();

    public DbSet<Meta> Meta => Set<Meta>();

    public DbSet<AppliedOp> AppliedOps => Set<AppliedOp>();

    public DbSet<ImportMap> ImportMaps => Set<ImportMap>();

    /// <summary>
    /// Starts a transaction and takes the counter lock as its first statement. Use it for any unit of
    /// work that reads before it writes (the sync endpoint), so it never holds row locks while waiting
    /// for the counter, which would allow deadlocks.
    /// </summary>
    public async Task<IDbContextTransaction> BeginSerializedWriteAsync(CancellationToken cancellationToken = default)
    {
        var transaction = await Database.BeginTransactionAsync(cancellationToken);
        try
        {
            await Database.ExecuteSqlRawAsync("UPDATE \"Meta\" SET \"Seq\" = \"Seq\" WHERE \"Id\" = 1", cancellationToken);
            return transaction;
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// Runs a unit of work in a serialized write transaction under the context's execution strategy: if the database reports a
    /// transient error the whole unit runs again from the start on a clean change tracker, so <paramref name="work"/> must
    /// hold no state outside the context and must commit the transaction itself.
    /// </summary>
    public Task<TResult> InSerializedWriteAsync<TResult>(
        Func<IDbContextTransaction, CancellationToken, Task<TResult>> work, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(work);
        return Database.CreateExecutionStrategy().ExecuteAsync(
            async token =>
            {
                ChangeTracker.Clear();
                await using var transaction = await BeginSerializedWriteAsync(token);
                return await work(transaction, token);
            },
            cancellationToken);
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        var changed = ChangeTracker.Entries<SyncEntity>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified)
            .ToList();
        if (changed.Count == 0)
        {
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }

        // Join the caller's transaction, or open one so the counter and the rows commit together.
        await using var own = Database.CurrentTransaction is null
            ? await Database.BeginTransactionAsync(cancellationToken)
            : null;

        // ToListAsync, not SingleAsync: EF would wrap the UPDATE in a subquery to compose Single.
        var last = (await Database.SqlQuery<long>(
                $"UPDATE \"Meta\" SET \"Seq\" = \"Seq\" + {changed.Count} WHERE \"Id\" = 1 RETURNING \"Seq\" AS \"Value\"")
            .ToListAsync(cancellationToken)).Single();
        var next = last - changed.Count;
        foreach (var entry in changed)
        {
            entry.Entity.Seq = ++next;
        }

        var rows = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        if (own is not null)
        {
            await own.CommitAsync(cancellationToken);
        }

        return rows;
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess) =>
        throw new NotSupportedException("Use SaveChangesAsync: Seq stamping is async.");

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<DateTime>()
            .HaveColumnType("timestamp with time zone")
            .HaveConversion<UtcDateTimeConverter>();
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);

        ConfigureSynced<Folder>(modelBuilder);
        ConfigureSynced<TaskList>(modelBuilder);
        ConfigureSynced<TaskItem>(modelBuilder);
        ConfigureSynced<TaskStep>(modelBuilder);

        modelBuilder.Entity<Folder>(e =>
        {
            e.ToTable("Folder");
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Rank).HasMaxLength(Core.Sync.FieldRules.MaxRank);
        });

        modelBuilder.Entity<TaskList>(e =>
        {
            e.ToTable("TaskList");
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Rank).HasMaxLength(Core.Sync.FieldRules.MaxRank);
            e.HasOne(x => x.Folder).WithMany().HasForeignKey(x => x.FolderId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.FolderId);
        });

        modelBuilder.Entity<TaskItem>(e =>
        {
            e.ToTable("TaskItem");
            e.Property(x => x.Title).HasMaxLength(500);
            e.Property(x => x.Notes); // text
            e.Property(x => x.DueDate).HasColumnType("date");
            // "C": keys compare by code point, as the clients compare them.
            e.Property(x => x.Rank).HasMaxLength(Core.Sync.FieldRules.MaxRank).UseCollation("C");
            e.HasOne(x => x.List).WithMany().HasForeignKey(x => x.ListId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.ListId, x.CompletedAt });
        });

        modelBuilder.Entity<TaskStep>(e =>
        {
            e.ToTable("Step");
            e.Property(x => x.Title).HasMaxLength(500);
            e.HasOne(x => x.Item).WithMany().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.TaskId);
        });

        modelBuilder.Entity<Meta>(e =>
        {
            e.ToTable("Meta", t => t.HasCheckConstraint("CK_Meta_SingleRow", "\"Id\" = 1"));
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.ServerClock).HasMaxLength(64).HasDefaultValue("");
            e.HasData(new Meta { Id = 1, Seq = 0, SchemaVersion = Data.Meta.CurrentSchemaVersion });
        });

        modelBuilder.Entity<AppliedOp>(e =>
        {
            e.ToTable("AppliedOp");
            e.HasKey(x => x.OpId);
            e.Property(x => x.OpId).ValueGeneratedNever();
        });

        modelBuilder.Entity<ImportMap>(e =>
        {
            e.ToTable("ImportMap");

            // One source item maps to one entity, so the entity id is the key. A composite string key would
            // make EF's identity map treat ids that differ only by case as the same row.
            e.HasKey(x => x.EntityId);
            e.Property(x => x.EntityId).ValueGeneratedNever();
            e.Property(x => x.Kind).HasMaxLength(20);

            // Graph ids are case-sensitive and many differ only by case. The "C" collation compares bytes, so they stay distinct
            // and sort the same on every cluster, whatever its locale.
            e.Property(x => x.SourceId).HasMaxLength(200).UseCollation("C");
            e.HasIndex(x => new { x.Kind, x.SourceId }).IsUnique();
        });
    }

    private static void ConfigureSynced<T>(ModelBuilder modelBuilder)
        where T : SyncEntity
    {
        modelBuilder.Entity<T>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Clocks).IsRequired().HasDefaultValue("{}");
            e.HasIndex(x => x.Seq).IsUnique();
            e.ToTable(t => t.HasCheckConstraint($"CK_{typeof(T).Name}_ClocksJson", "\"Clocks\"::jsonb IS NOT NULL"));
        });
    }
}
