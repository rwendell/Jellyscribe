using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace LetterboxdSync.Tests;

/// <summary>
/// LetterboxdApiClient.SetLatestDiaryEntryRatingAsync: the film rating and the diary entry rating
/// are separate on Letterboxd, so a late rating has to PATCH the member's most recent dated entry.
/// The mocked reply shapes follow GET /log-entries and PATCH /log-entry/{id} as the live review
/// tests read them.
/// </summary>
public class ApiClientDiaryRatingTests
{
    // Distinct from every other test's TMDb ids: the film lookup cache is process-wide.
    private const int TmdbId = 424242;
    private const string Lid = "2b9z";

    private sealed record Sent(HttpMethod Method, string Path, string? Body);

    private static string Entry(string id, string date, double? rating = null)
    {
        var entry = new Dictionary<string, object?>
        {
            ["id"] = id,
            ["name"] = "The Two Towers",
            ["film"] = new { id = Lid, name = "The Two Towers" },
            ["diaryDetails"] = new { diaryDate = date, rewatch = false },
            ["like"] = false,
            ["whenCreated"] = date + "T20:00:00Z",
        };
        if (rating.HasValue)
            entry["rating"] = rating.Value;
        return JsonSerializer.Serialize(entry);
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) => new(status) { Content = new StringContent(body) };

    private static async Task<(LetterboxdApiClient Client, List<Sent> Sent)> ClientAsync(
        string[] entries,
        Func<HttpResponseMessage>? patch = null)
    {
        LetterboxdApiClient.ResetFilmCacheForTesting(TmdbId);
        var sent = new List<Sent>();
        var handler = ApiTestHelpers.CreateAuthenticatedHandler(request =>
        {
            var path = request.RequestUri!.AbsolutePath;
            var body = request.Content?.ReadAsStringAsync().Result;
            if (path.EndsWith("/films", StringComparison.Ordinal) && request.Method == HttpMethod.Get)
                return Json(HttpStatusCode.OK, JsonSerializer.Serialize(new
                {
                    items = new[]
                    {
                        new
                        {
                            id = Lid,
                            name = "The Two Towers",
                            links = new[] { new { type = "letterboxd", id = Lid, url = "https://letterboxd.com/film/the-lord-of-the-rings-the-two-towers/" } }
                        }
                    }
                }));
            if (path.EndsWith("/auth/token", StringComparison.Ordinal) || path.EndsWith("/me", StringComparison.Ordinal))
                return null;

            sent.Add(new Sent(request.Method, path, body));
            if (path.EndsWith("/log-entries", StringComparison.Ordinal) && request.Method == HttpMethod.Get)
                return Json(HttpStatusCode.OK, $"{{\"items\":[{string.Join(',', entries)}]}}");
            if (path.Contains("/log-entry/", StringComparison.Ordinal) && request.Method == HttpMethod.Patch)
                return patch?.Invoke() ?? Json(HttpStatusCode.OK, "{\"data\":{},\"messages\":[]}");
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var client = new LetterboxdApiClient(NullLogger.Instance, handler) { EntryReadRetryDelay = TimeSpan.Zero };
        await client.AuthenticateAsync("diary-rating-user", "pass");
        return (client, sent);
    }

    [Fact]
    public async Task MostRecentDatedEntry_IsPatchedWithOnlyTheRating()
    {
        var (client, sent) = await ClientAsync(new[]
        {
            Entry("older", "2025-01-02", 3.0),
            Entry("latest", "2026-12-04"),
        });
        using var owned = client;

        var result = await client.SetLatestDiaryEntryRatingAsync(TmdbId, 3.5);

        Assert.Equal(DiaryRatingResult.Updated, result);
        var patch = Assert.Single(sent, s => s.Method == HttpMethod.Patch);
        Assert.EndsWith("/log-entry/latest", patch.Path);
        using var doc = JsonDocument.Parse(patch.Body!);
        Assert.Equal(3.5, doc.RootElement.GetProperty("rating").GetDouble());
        Assert.Single(doc.RootElement.EnumerateObject());
        Assert.DoesNotContain(sent, s => s.Method == HttpMethod.Post);
    }

    [Fact]
    public async Task NoDatedEntry_ReturnsNoEntry_AndPatchesNothing()
    {
        // A review-only log entry has no diaryDetails: there is no diary row to rate.
        var entries = new[] { "{\"id\":\"review-only\",\"film\":{\"id\":\"2b9z\"}}" };
        var (client, sent) = await ClientAsync(entries);
        using var owned = client;

        var result = await client.SetLatestDiaryEntryRatingAsync(TmdbId, 3.5);

        Assert.Equal(DiaryRatingResult.NoEntry, result);
        Assert.DoesNotContain(sent, s => s.Method == HttpMethod.Patch);
    }

    [Fact]
    public async Task BusinessRuleErrorInA200_Throws()
    {
        var (client, _) = await ClientAsync(
            new[] { Entry("latest", "2026-12-04") },
            () => Json(HttpStatusCode.OK, "{\"data\":{},\"messages\":[{\"type\":\"Error\",\"code\":\"InvalidRatingValue\",\"title\":\"Invalid rating\"}]}"));
        using var owned = client;

        var ex = await Assert.ThrowsAsync<Exception>(() => client.SetLatestDiaryEntryRatingAsync(TmdbId, 9));
        Assert.Contains("InvalidRatingValue", ex.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task HttpFailure_Throws()
    {
        var (client, _) = await ClientAsync(
            new[] { Entry("latest", "2026-12-04") },
            () => Json(HttpStatusCode.ServiceUnavailable, "{}"));
        using var owned = client;

        await Assert.ThrowsAsync<Exception>(() => client.SetLatestDiaryEntryRatingAsync(TmdbId, 3.5));
    }
}
