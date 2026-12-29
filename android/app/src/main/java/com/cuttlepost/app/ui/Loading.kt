package com.cuttlepost.app.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

/**
 * The mascot looking around above a moving bar, for a screen with nothing to show yet.
 *
 * [launching] shows it at once and makes the mascot pop up. Elsewhere it waits a moment,
 * so a quick load doesn't flash.
 */
@Composable
fun LoadingView(modifier: Modifier = Modifier, size: Dp = 96.dp, launching: Boolean = false) {
    val visible = remember { Animatable(if (launching) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!launching) {
            delay(300)
            visible.animateTo(1f, tween(150))
        }
    }
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
        modifier = modifier.padding(16.dp).graphicsLayer { alpha = visible.value },
    ) {
        Mascot(size, mood = MascotMood.Loading, peeks = launching)
        LoadingBar()
        Text("Loading…", style = Theme.bodyStyle(15.sp, FontWeight.Medium).copy(color = Theme.textSecondary))
    }
}

/** An amber segment sliding along a track. With animations off, the whole track is amber. */
@Composable
fun LoadingBar(modifier: Modifier = Modifier) {
    val animated = rememberAnimationsEnabled()
    val position = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (animated) position.animateTo(1f, infiniteRepeatable(tween(800), RepeatMode.Reverse))
    }
    Canvas(modifier.size(width = 140.dp, height = 5.dp)) {
        val round = CornerRadius(size.height / 2)
        val segment = if (animated) 52.dp.toPx() else size.width
        drawRoundRect(Theme.surface3, cornerRadius = round)
        drawRoundRect(
            Theme.accent,
            topLeft = Offset(position.value * (size.width - segment), 0f),
            size = Size(segment, size.height),
            cornerRadius = round,
        )
    }
}

/** Logo and name at the top of each main screen, matching the iOS top bar. */
@Composable
fun BrandBar(modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = modifier.padding(start = 20.dp, top = 12.dp, end = 20.dp),
    ) {
        Mascot(30.dp)
        Text("Cuttlepost", style = Theme.displayStyle(18.sp, FontWeight.Bold))
    }
}
