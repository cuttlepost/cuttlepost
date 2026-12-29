package com.cuttlepost.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import com.cuttlepost.app.AuthPhase
import kotlinx.coroutines.delay

/** Shown at launch while a saved session is checked. */
@Composable
fun LaunchScreen() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        LoadingView(size = 120.dp, launching = true)
    }
}

/**
 * One wink after signing in. It covers the aliases while they load, so it adds no waiting
 * of its own. A restored session goes straight to the aliases.
 */
@Composable
fun SignedInWink(phase: AuthPhase, restoring: Boolean) {
    val animated = rememberAnimationsEnabled()
    var signingIn by remember { mutableStateOf(false) }
    var winking by remember { mutableStateOf(false) }

    LaunchedEffect(phase, restoring) {
        if (phase != AuthPhase.LoggedIn) {
            winking = false
            signingIn = !restoring
        } else if (signingIn) {
            signingIn = false
            winking = animated
        }
    }
    LaunchedEffect(winking) {
        if (winking) {
            delay(800)
            winking = false
        }
    }
    AnimatedVisibility(winking, enter = EnterTransition.None, exit = fadeOut(tween(200))) {
        Box(
            // Takes the touches, so nobody taps an alias they can't see.
            Modifier.fillMaxSize().background(Theme.canvas).pointerInput(Unit) {},
            contentAlignment = Alignment.Center,
        ) { Mascot(120.dp, mood = MascotMood.Wink) }
    }
}
