use command_lab::{open_page, show};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::test::{mock_builder, mock_context, noop_assets};

// region command
#[derive(Deserialize)]
struct Trip {
    city: String,
    nights: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Quote {
    total_yuan: u32,
    note: Option<String>,
}

#[tauri::command]
fn quote_trip(trip: Trip, daily_limit: u32, note: Option<String>) -> Result<Quote, String> {
    let total_yuan = trip
        .nights
        .checked_mul(daily_limit)
        .ok_or_else(|| format!("{} 的住宿金额太大，算不出来", trip.city))?;
    Ok(Quote { total_yuan, note })
}
// endregion command

fn main() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![quote_trip])
        .build(mock_context(noop_assets()))
        .expect("无法创建应用");
    let page = open_page(&app, "main");

    // region calls
    let trip = json!({ "city": "上海", "nights": 2 });
    show(
        &page,
        "quote_trip",
        json!({ "trip": trip, "dailyLimit": 650 }),
    );
    show(
        &page,
        "quote_trip",
        json!({ "trip": trip, "daily_limit": 650 }),
    );
    show(
        &page,
        "quote_trip",
        json!({ "trip": trip, "dailyLimit": "650" }),
    );
    show(
        &page,
        "quote_trip",
        json!({ "trip": { "city": "上海" }, "dailyLimit": 650 }),
    );
    show(
        &page,
        "quote_trip",
        json!({ "trip": trip, "dailyLimit": -1 }),
    );
    show(
        &page,
        "quote_trip",
        json!({ "trip": { "city": "上海", "nights": 9_000_000 }, "dailyLimit": 650 }),
    );
    show(
        &page,
        "quoteTrip",
        json!({ "trip": trip, "dailyLimit": 650 }),
    );
    // endregion calls
}
