package com.example.events;
import java.util.Objects;
public record EventEnvelope<T extends Event>(T event, long occurredAt) {
 public EventEnvelope { Objects.requireNonNull(event); if (occurredAt < 0) throw new IllegalArgumentException("occurredAt"); }
 public String describe() { return switch (event) { case UserSignedUp signup -> "signup:" + signup.email(); case FileUploaded file -> "file:" + file.path() + ":" + file.bytes(); }; }
}
