package com.cuttlepost.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

enum class MascotMood {
    Still,

    /** Blinks every few seconds. */
    Idle,

    /** Eyes shut, for while a passphrase is typed. */
    Shy,
    Wink,

    /** Looks from side to side. */
    Loading,
}

/** False when the person turned animations off in the system settings. */
@Composable
fun rememberAnimationsEnabled(): Boolean = remember { ValueAnimator.areAnimatorsEnabled() }

/**
 * The cuttlefish from the logo, drawn in code so it can move, matching the iOS `Mascot`.
 * The shapes match `peeking()` in `website/scripts/icons.mjs`; change both together.
 *
 * [peeks] makes it pop up from behind the letter when it first appears.
 */
@Composable
fun Mascot(
    size: Dp,
    modifier: Modifier = Modifier,
    mood: MascotMood = MascotMood.Still,
    peeks: Boolean = false,
) {
    val animated = rememberAnimationsEnabled()
    val pose = remember { MascotPose(up = !peeks || !animated) }

    LaunchedEffect(mood) { if (animated) pose.act(mood) else pose.hold(mood) }

    Canvas(modifier.size(size)) {
        scale(this.size.width / 100f, pivot = Offset.Zero) { drawMascot(pose) }
    }
}

/** Everything about the mascot that moves. */
private class MascotPose(up: Boolean) {
    /** 0 is hidden behind the letter, 1 is up. */
    val rise = Animatable(if (up) 1f else 0f)
    val arms = Animatable(if (up) 1f else 0f)

    /** 0 is shut, 1 is open. */
    val leftEye = Animatable(1f)
    val rightEye = Animatable(1f)

    /** -1 looks left, 1 looks right. The frill ripples along with it. */
    val gaze = Animatable(0f)
    val hop = Animatable(0f)

    /** Without animations: go straight to the mood's resting pose. */
    suspend fun hold(mood: MascotMood) {
        leftEye.snapTo(if (mood == MascotMood.Shy) 0f else 1f)
        rightEye.snapTo(if (mood == MascotMood.Shy || mood == MascotMood.Wink) 0f else 1f)
    }

    suspend fun act(mood: MascotMood) {
        if (arms.value < 1f) peek()
        settle(eyes = if (mood == MascotMood.Shy) 0f else 1f)
        when (mood) {
            MascotMood.Still, MascotMood.Shy -> Unit
            MascotMood.Idle -> while (true) {
                delay(Random.nextLong(2500, 4500))
                blink()
            }
            MascotMood.Wink -> {
                coroutineScope {
                    launch { rightEye.animateTo(0f, tween(120)) }
                    launch { hop.animateTo(1f, spring(Spring.DampingRatioMediumBouncy, Spring.StiffnessMedium)) }
                }
                coroutineScope {
                    launch { rightEye.animateTo(1f, tween(200)) }
                    launch { hop.animateTo(0f, tween(200)) }
                }
            }
            MascotMood.Loading -> while (true) {
                for (side in listOf(1f, -1f, 1f, -1f)) {
                    gaze.animateTo(side, tween(600, easing = FastOutSlowInEasing))
                    delay(100)
                }
                blink()
            }
        }
    }

    private suspend fun peek() {
        delay(100)
        coroutineScope {
            launch { rise.animateTo(1f, spring(Spring.DampingRatioLowBouncy, Spring.StiffnessMediumLow)) }
            launch {
                delay(250)
                arms.animateTo(1f, tween(150))
            }
        }
    }

    private suspend fun blink() {
        eyesTo(0f, 80)
        eyesTo(1f, 120)
    }

    private suspend fun settle(eyes: Float) = coroutineScope {
        launch { eyesTo(eyes, 180) }
        launch { gaze.animateTo(0f, tween(180)) }
        launch { hop.animateTo(0f, tween(180)) }
        Unit
    }

    private suspend fun eyesTo(open: Float, millis: Int) = coroutineScope {
        launch { leftEye.animateTo(open, tween(millis)) }
        launch { rightEye.animateTo(open, tween(millis)) }
        Unit
    }
}

private val Ink = Color(0xFF1A1205)
private val Cream = Color(0xFFFFF8E6)
private val Fin = Color(0xFFFFD566)
private val Flap = Color(0xFFE09600)

private fun path(data: String): Path = PathParser().parsePathString(data).toPath()

private val FrillPath = Path().apply {
    for (degrees in 0 until 360 step 3) {
        val angle = degrees * PI / 180
        val wave = 2.6 * sin(angle * 9)
        val x = (50 + (40 + wave) * cos(angle)).toFloat()
        val y = (42 + (36 + wave) * sin(angle)).toFloat()
        if (degrees == 0) moveTo(x, y) else lineTo(x, y)
    }
    close()
}
private val BodyPath = path("M50 10C70 10 82 28 82 50C82 58 80 65 76 70H24C20 65 18 58 18 50C18 28 30 10 50 10Z")
private val FlapPath = path("M0 0H100V15L53 34Q50 35.5 47 34L0 15Z")
private val LetterPath =
    path("M15 62H85A7 7 0 0 1 92 69V88A7 7 0 0 1 85 95H15A7 7 0 0 1 8 88V69A7 7 0 0 1 15 62Z")
private val FoldPath = path("M12 66L46 81Q50 83 54 81L88 66")
private val ArmsPath = path("M14 62V68M26 63V70M74 63V70M86 62V68")

/** Cuttlefish pupils are shaped like a W. Drawn around the centre of the eye. */
private val PupilPath = path("M-7.5 -1.4C-6.9 6.2 -1.9 6.2 0 0.5C1.9 6.2 6.9 6.2 7.5 -1.4")
private val LidPath = path("M-8 0Q0 7 8 0")

private fun line(width: Float) = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round)

/** One frame, on the logo's 100 by 100 grid. */
private fun DrawScope.drawMascot(pose: MascotPose) {
    // The hop leans around the bottom of the letter.
    withTransform({
        translate(0f, -6f * pose.hop.value)
        rotate(4f * pose.hop.value, pivot = Offset(50f, 95f))
    }) {
        // Below 80 it would show under the letter.
        clipRect(left = -20f, top = -30f, right = 120f, bottom = 80f) {
            translate(0f, 66f * (1f - pose.rise.value)) { drawFish(pose) }
        }
        drawPath(LetterPath, Cream)
        drawPath(LetterPath, Theme.canvas, style = line(4f))
        drawPath(FoldPath, Theme.canvas, style = line(4f))
        translate(0f, 7f * (1f - pose.arms.value)) {
            drawPath(ArmsPath, Theme.accent, alpha = pose.arms.value.coerceIn(0f, 1f), style = line(10f))
        }
    }
}

private fun DrawScope.drawFish(pose: MascotPose) {
    val ripple = pose.gaze.value
    scale(1f + 0.045f * ripple, 1f - 0.035f * ripple, pivot = Offset(50f, 42f)) { drawPath(FrillPath, Fin) }
    drawPath(BodyPath, Theme.accent)
    clipPath(BodyPath) { drawPath(FlapPath, Flap) }
    drawEye(33.5f, pose.leftEye.value, pose.gaze.value)
    drawEye(66.5f, pose.rightEye.value, pose.gaze.value)
}

private fun DrawScope.drawEye(x: Float, openness: Float, gaze: Float) {
    val open = openness.coerceIn(0f, 1f)
    translate(x, 45f) {
        if (open > 0.05f) {
            scale(1f, open, pivot = Offset.Zero) {
                drawCircle(Cream, radius = 13f, center = Offset.Zero)
                translate(4f * gaze, 0f) { drawPath(PupilPath, Ink, style = line(4.7f)) }
            }
        }
        if (open < 0.3f) drawPath(LidPath, Ink, alpha = 1f - open / 0.3f, style = line(4.7f))
    }
}
