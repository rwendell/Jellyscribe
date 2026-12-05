using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using LetterboxdSync;
using LetterboxdSync.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Mvc;
using NSubstitute;
using Xunit;

namespace LetterboxdSync.Tests;

/// <summary>
/// GET/POST RatingPrompt: the post-playback dialog only offers recently played, unrated films
/// to users who actually have a rating-syncing account, and saves the chosen stars into Jellyfin
/// (the normal rating sync does the Letterboxd write).
/// </summary>
[Collection("Plugin")]
public class RatingPromptApiTests
{
    private static (ControllerTestHarness Harness, User User, Movie Movie) MakeHarness(
        bool played = true, double? rating = null, DateTime? lastPlayed = null)
    {
        var user = new User("lachlan", "test-provider-id", "test-reset-id");
        var h = new ControllerTestHarness(currentUserId: user.Id.ToString("N"));
        h.UserManager.GetUsers().Returns(new List<User> { user });
        h.Config.PromptForRating = true;
        h.AddAccount(user.Id.ToString("N"), "lb-user");

        var movie = new Movie
        {
            Id = Guid.NewGuid(),
            Name = "The Two Towers",
            ProductionYear = 2002,
        };
        h.LibraryManager.GetItemList(Arg.Any<InternalItemsQuery>()).Returns(new List<BaseItem> { movie });
        h.LibraryManager.GetItemById(movie.Id).Returns(movie);
        h.UserDataManager.GetUserData(user, movie).Returns(new UserItemData
        {
            Key = "k",
            Played = played,
            Rating = rating,
            LastPlayedDate = lastPlayed ?? DateTime.UtcNow.AddMinutes(-5),
        });

        return (h, user, movie);
    }

    private static (bool Enabled, string? Id) ReadPrompt(ActionResult result)
    {
        var ok = Assert.IsType<OkObjectResult>(result);
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        var enabled = doc.RootElement.GetProperty("enabled").GetBoolean();
        var item = doc.RootElement.GetProperty("item");
        return (enabled, item.ValueKind == JsonValueKind.Object ? item.GetProperty("id").GetString() : null);
    }

    [Fact]
    public void RecentPlayedUnratedMovie_IsOffered()
    {
        var (h, _, movie) = MakeHarness();
        using var _ = h;

        var (enabled, id) = ReadPrompt(h.Controller.GetRatingPrompt());

        Assert.True(enabled);
        Assert.Equal(movie.Id.ToString("N"), id);
    }

    [Fact]
    public void RatedMovie_IsNotOffered()
    {
        var (h, _, _) = MakeHarness(rating: 7);
        using var __ = h;

        var (enabled, id) = ReadPrompt(h.Controller.GetRatingPrompt());

        Assert.True(enabled);
        Assert.Null(id);
    }

    [Fact]
    public void OldPlayback_IsNotOffered()
    {
        var (h, _, _) = MakeHarness(lastPlayed: DateTime.UtcNow.AddHours(-7));
        using var __ = h;

        var (enabled, id) = ReadPrompt(h.Controller.GetRatingPrompt());

        Assert.True(enabled);
        Assert.Null(id);
    }

    [Fact]
    public void PromptOff_ReturnsDisabled()
    {
        var (h, _, _) = MakeHarness();
        using var __ = h;
        h.Config.PromptForRating = false;

        var (enabled, id) = ReadPrompt(h.Controller.GetRatingPrompt());

        Assert.False(enabled);
        Assert.Null(id);
    }

    [Fact]
    public void NoRatingSyncingAccount_ReturnsDisabled()
    {
        var (h, _, _) = MakeHarness();
        using var __ = h;
        h.Config.Accounts.Clear();

        var (enabled, id) = ReadPrompt(h.Controller.GetRatingPrompt());

        Assert.False(enabled);
        Assert.Null(id);
    }

    [Fact]
    public void Save_WritesHalfStarsAsJellyfinRating()
    {
        var (h, user, movie) = MakeHarness();
        using var _ = h;

        var result = h.Controller.SaveRatingPrompt(new RatingPromptRequest
        {
            ItemId = movie.Id.ToString("N"),
            Rating = 3.5,
        });

        Assert.IsType<OkObjectResult>(result);
        h.UserDataManager.Received(1).SaveUserData(
            user,
            movie,
            Arg.Is<UserItemData>(d => d.Rating == 7),
            UserDataSaveReason.UpdateUserRating,
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public void Save_RejectsUnplayedMovie()
    {
        var (h, _, movie) = MakeHarness(played: false);
        using var __ = h;

        var result = h.Controller.SaveRatingPrompt(new RatingPromptRequest
        {
            ItemId = movie.Id.ToString("N"),
            Rating = 3.5,
        });

        Assert.IsType<BadRequestObjectResult>(result);
        h.UserDataManager.DidNotReceiveWithAnyArgs().SaveUserData(default!, default!, default!, default, default);
    }

    [Theory]
    [InlineData(0.0)]
    [InlineData(0.3)]
    [InlineData(5.5)]
    public void Save_RejectsRatingsOffTheHalfStarScale(double rating)
    {
        var (h, _, movie) = MakeHarness();
        using var __ = h;

        var result = h.Controller.SaveRatingPrompt(new RatingPromptRequest
        {
            ItemId = movie.Id.ToString("N"),
            Rating = rating,
        });

        Assert.IsType<BadRequestObjectResult>(result);
    }

    [Fact]
    public void Save_UnknownMovie_ReturnsNotFound()
    {
        var (h, _, _) = MakeHarness();
        using var __ = h;

        var result = h.Controller.SaveRatingPrompt(new RatingPromptRequest
        {
            ItemId = Guid.NewGuid().ToString("N"),
            Rating = 3.5,
        });

        Assert.IsType<NotFoundObjectResult>(result);
    }
}
