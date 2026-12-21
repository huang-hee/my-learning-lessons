package com.example.events;
public sealed interface Event permits UserSignedUp, FileUploaded { String id(); }